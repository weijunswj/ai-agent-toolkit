'use strict';

// The lanes are the fewest pieces that can be moving, neither more nor fewer, the board draws as many, whose an open pull request is never hangs on an order
// in a list, and nobody is shown on one that he cannot have made (#1808 rows 479, 490 and 495): asked of small worlds made by program
// (support/maker-worlds.cjs). There are too many for a test file, so this asks one of each set of jobs with each number of pull requests, a different one of each
// in turn; `MAKER_WORLDS=<parts>/<part>` asks a part of them all.
// The failures it prevents: three reviews each found one more case where the code named somebody by his place in a list, and the fourth two where a lane was lost because nobody could be named.

const assert = require('node:assert/strict');
const test = require('node:test');
const { KINDS, SECOND, asked: askedOf, nameOf, wrongs } = require('./support/maker-worlds.cjs');

test('rows 479, 490 and 495: as many lanes as pieces move, and in every order of the record the same lanes, names and line, nobody on one he cannot have made', () => {
  const { worlds: asked, whole } = askedOf(), found = new Map();
  let orders = 0, bad = 0;
  for (const world of asked) {
    const { asked: count, wrong } = wrongs(world, { whole: false });
    orders += count; bad += wrong.length ? 1 : 0;
    for (const what of wrong) found.set(what, [...(found.get(what) || []), nameOf(world)]);
  }
  console.log(`${asked.length} worlds in ${orders} orders, ${bad} wrong`);
  assert.deepEqual([...found].map(([what, names]) => `${what}: ${names.length}, such as ${names[0]}`), []);
  if (!whole) return;
  // Each kind stands in the share.
  const seen = pick => new Set(asked.flatMap(pick));
  assert.deepEqual(seen(world => world.kinds), new Set(Object.keys(KINDS).filter(kind => !KINDS[kind].lands)));
  assert.deepEqual(seen(world => world.second), new Set(Object.keys(SECOND)));
  assert.deepEqual(seen(world => world.pulls.map(({ slot }) => slot)), new Set([0, 1, 2, 3]));
  assert.deepEqual(seen(world => [world.pulls.length]), new Set([0, 1, 2, 3]));
  assert.deepEqual(seen(world => [world.tracks === null ? 'none' : world.tracks >= 170 ? 'another\'s' : world.tracks >= 140 ? 'one of them' : 'its own']), new Set(['none', 'another\'s', 'one of them', 'its own']));
  assert.deepEqual(seen(world => [world.unread]), new Set([null, 'all', 'one']));
  assert.deepEqual(seen(world => world.pulls.map(({ look }) => look)), new Set([0, 1, 2, 3]));
});
