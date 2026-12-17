'use strict';

// Does the lookup find the right existing record? Over this repository's own public records, cut short and
// frozen (repo/tests/fixtures/toolkit-lookup/).
const assert = require('node:assert/strict');
const test = require('node:test');
const { LookupWorld, rawFixture } = require('./support/lookup-world.cjs');
const { RecordFinder } = require('../scripts/toolkit-lookup-finder.cjs');
const { stem, topicWords } = require('../scripts/toolkit-lookup-index.cjs');
const { ownWords } = require('../scripts/toolkit-lookup-prompt-hook.cjs');

const tags = hits => hits.map(hit => hit.record.tag);

async function finderOf(t, file) {
  const { fixture, issues, comments } = rawFixture(file);
  const world = new LookupWorld({ issues, comments, parents: fixture.parents, now: fixture.now });
  t.after(() => world.close());
  return { fixture, world, finder: new RecordFinder({ names: world.names, set: await world.records(), nowMs: world.now }) };
}

test('a plain question about an old decision finds it', async t => {
  const { finder } = await finderOf(t, 'questions.json');
  const hits = finder.closest('does turning governance off leave a file in the repo?');
  assert.ok(tags(hits).slice(0, 5).includes('INT-TK421-1413'), tags(hits).join(' '));
});

test('a long message on two subjects, with a quote, still leads to the decision', async t => {
  const { finder } = await finderOf(t, 'questions.json');
  const message = `<!-- reply 1 -->
> "Fully off" means every part agrees: the programme file on GitHub, the answer kept on this computer, and no workflow or rule still running.

so once it is off there is no governance file in the repo, only an answer in a local gitignored folder or similar, right?


also the titles of the child tasks look wrong to me after all the merging and splitting. can you go over every task once and correct them? a short label in front would help too, so i can see which ones get worked on first, going by the order we agreed on.`;
  const shown = finder.closest(ownWords(message)).flatMap(hit => [hit.record, hit.before, hit.after]).map(record => record?.tag);
  assert.ok(shown.includes('INT-TK421-1413'), shown.join(' '));
});

test('at least 8 in 10 of the frozen questions find their record in the first five', async t => {
  const { fixture, finder } = await finderOf(t, 'questions.json');
  const missed = fixture.questions.filter(([question, answer]) => !tags(finder.closest(question)).slice(0, 5).includes(answer));
  const found = fixture.questions.length - missed.length;
  t.diagnostic(`${found} of ${fixture.questions.length} in the first five; missed: ${missed.map(([question]) => question).join(' | ')}`);
  assert.ok(found >= 0.8 * fixture.questions.length, `${found} of ${fixture.questions.length}`);
});

test('a decision lists the open rows it makes wrong, most of them in the first thirty', async t => {
  const { fixture, world } = await finderOf(t, 'queue-decision.json');
  const { code, text } = await world.command('--affected', fixture.decision);
  assert.equal(code, 0, text);
  const listed = [...text.matchAll(/^- #(\d+) row (\d+), open/gm)].map(match => `${match[1]}.${match[2]}`);
  const found = fixture.changed.filter(row => listed.includes(row));
  t.diagnostic(`${found.length} of ${fixture.changed.length} changed rows among ${listed.length} listed`);
  assert.equal(listed.length, 30);
  assert.ok(found.length >= 9, `${found.length}: ${found.join(' ')}`);
  assert.match(text, /This is a first list; other rows may be affected\.\n$/);
});

test('a row and the decision it names are linked both ways, a replaced decision says so, and a name with no record is said', async t => {
  const world = new LookupWorld({
    parents: [{ issue: 1, record_prefix: 'INT-FX1-' }],
    issues: [{ number: 1, title: 'Programme' }, { number: 20, title: 'Invoices', body: '## DONE WHEN\n\n- [ ] Invoices are numbered by year (INT-FX1-2)\n- [x] Credit notes follow INT-FX1-99\n' }],
    comments: [
      { id: 101, issue: 1, body: 'INT-FX1-1 OWNER-DECISION: invoices are numbered by customer\n\n---\n\nFirst choice.', created_at: '2026-11-01T00:00:00Z' },
      { id: 102, issue: 1, body: 'INT-FX1-2 OWNER-DECISION: invoices are numbered by year\nSUPERSEDES=INT-FX1-1\n\n---\n\nChanged.', created_at: '2026-11-20T00:00:00Z' },
    ],
  });
  t.after(() => world.close());
  const { text } = await world.command('--find', 'how are invoices numbered');
  assert.match(text, /^- INT-FX1-2, comment on #1, 20 Nov 2026: .*; named by #20 row 1/m);
  assert.match(text, /^- INT-FX1-1, comment on #1, 1 Nov 2026, REPLACED by INT-FX1-2: /m);
  assert.match(text, /^- #20 row 1, open: .*; names INT-FX1-2$/m);
  assert.match((await world.command('--find', 'credit notes')).text, /^- #20 row 2, closed: .*; names INT-FX1-99 \(no record found\)/m);
  assert.match((await world.command('--name', 'INT-FX1-99')).text, /^No record found for INT-FX1-99 \(checked on GitHub just now\)\.\nNamed by:\n- #20 row 2/);
  const old = (await world.command('--name', 'INT-FX1-1')).text;
  assert.match(old, /REPLACED by INT-FX1-2/);
  assert.match(old, /Named by:\n- INT-FX1-2/);
});

test('words match whatever their ending or language, and filler words are left out', () => {
  for (const [a, b] of [['closing', 'closed'], ['merges', 'merged'], ['planned', 'planning'], ['queries', 'query']]) assert.equal(stem(a), stem(b), `${a} ${b}`);
  assert.equal(stem('pass'), 'pass');
  assert.deepEqual(topicWords('ok can you please go on with it'), []);
  assert.deepEqual(topicWords('Wo liegt die Rechnung, Größe 5?'), ['wo', 'liegt', 'die', 'rechnung', 'größe']);
  assert.ok(topicWords('発注書の番号').length >= 2);
});
