'use strict';

// What new cases do to repo/scripts/toolkit-compare-main.cjs, on made-up checks: they are read beside what main's cases give, never
// in its place. A file of its own, or the others would pass their time budget.
const assert = require('node:assert/strict');
const test = require('node:test');
const { CASES, READER, TABLE, compare, forms, reader, table } = require('./toolkit-compare-main-support.cjs');
const { CaseJoiner, CaseShares } = require('../scripts/toolkit-compare-texts.cjs');

const OLD = Array.from({ length: 16 }, (one, at) => `old${at} a; X`); const UNRELATED = ['true && X', 'zzyzx X', 'ls; X', '(true; X)', "sh -c 'X'"];
// A command passes where two words of main's own cases stand in it, which only a joined text brings together.
const TOGETHER = '/old2 /.test(text) && /old7 /.test(text)'; const count = said => Number(/check \(shell\): (\d+) texts read/.exec(said)[1]);
const side = (list, passes, texts = 200) => ({ [READER]: `${reader(passes)}// ${passes}`, [CASES]: forms(list), [TABLE]: table({ texts }) });

test('a loss that only joined texts of main\'s cases show is found, however many unrelated cases are new', async () => {
  for (const added of [[], UNRELATED, Array.from({ length: 300 }, (one, at) => `new${at} X`)]) {
    const { code, said } = await compare({ before: side(OLD), now: side([...added, ...OLD], TOGETHER) });
    assert.equal(code, 1, `${added.length} new: ${said}`); assert.match(said, /LOST \d+ with old[27] /, `${added.length} new`);
  }
});

test('a loss that needs a new case beside an old one is found too', async () => {
  const { code, said } = await compare({ before: side(OLD), now: side([...OLD, 'zzyzx X'], '/zzyzx /.test(text) && /old7 /.test(text)') });
  assert.equal(code, 1, said); assert.match(said, /LOST \d+ with (?:zzyzx|old7) /);
});

// Each number once filled up with main's cases counted in. What was read so is still read, now that a number counts the joined texts alone.
test('each text that a plain draw of main\'s cases gives a kind of command is read, with and without new cases', () => {
  const fresh = Array.from({ length: 50 }, (one, at) => [`zq${at} X`, `zq${at} && X`, `(zq${at}; X)`, `sh -c 'zq${at}; X'`][at % 4]); const counts = [200, 100, 50];
  for (const seed of [1, 2, 3]) {
    const joiner = new CaseJoiner({ cases: OLD, added: [], seed }); const start = [...new Set([...OLD, ...joiner.plain()])]; const plain = counts.map(count => joiner.draw(count, start));
    for (const added of [[], fresh]) new CaseShares({ known: OLD, cases: [...added, ...OLD], added, first: [...added, ...OLD], seed }).draw(counts).forEach((texts, at) => { const read = new Set(texts); assert.ok(plain[at].length > start.length, 'some are joined'); assert.deepEqual(plain[at].filter(text => !read.has(text)), [], `seed ${seed}, kind ${at}, ${added.length} new`); });
  }
});

test('the number of a table counts the joined texts alone, main\'s and as many again with the new cases', async () => {
  const read = []; for (const [list, texts] of [[OLD, 10], [OLD, 20], [[...OLD, 'zzyzx X'], 20]]) { const { code, said } = await compare({ before: side(OLD, '0', texts), now: side(list, 'false', texts) }); assert.equal(code, 0, said); read.push(count(said)); }
  const [ten, twenty, both] = read;
  assert.equal(twenty - ten, 10, 'ten more are ten more read'); assert.ok(ten > OLD.length + 10 - 1, `${ten} read`);
  assert.ok(both - twenty >= 21, `the new case and twenty texts more: ${both} after ${twenty}`);
});
