'use strict';

// The start, the queue and the turn end say one number of lanes, and the right one, also when nobody has read the whole programme again (#1808 rows 473, 479 and 490): after one accepted write on a task (a return, a
// stop, a close, a fix round, a start), with one, two or three landing steps under way, and with both. Asked of the worlds of programme-maker-worlds.test.cjs, a third of its share here; `MAKER_WORLDS=<parts>/<part>` asks a part of them all,
// and `MAKER_WORLDS=share/<0 to 2>` another third of the share. What each says is beside what is so by the facts alone (support/maker-moments.cjs).
// The failures it prevents: one builder at work stood for any number of landing steps, so a start went past the limit; and after a write on one task the turn end went on with what the others had counted before it.

const assert = require('node:assert/strict');
const test = require('node:test');
const { KINDS, SECOND, asked } = require('./support/maker-worlds.cjs');
const { Readers, moments, nameOf } = require('./support/maker-moments.cjs');

const [parts, part] = (process.env.MAKER_WORLDS ?? 'share/0').split('/');

test('the start, the queue and the turn end count as many lanes as pieces move: after a whole read, after one write, and with landing steps under way', () => {
  const ofShare = parts === 'share', worlds = [...asked(ofShare ? {} : process.env).worlds.entries()].filter(([at]) => !ofShare || at % 3 === Number(part));
  const readers = new Readers(), found = new Map(), count = new Map(), bad = new Map(), writes = new Set();
  try {
    for (const [at, world] of worlds) for (const { kind, moment, right, start, end } of moments(world, at, readers)) {
      count.set(kind, (count.get(kind) ?? 0) + 1);
      if (kind === 'write') writes.add(moment.replace(/\d+/g, 'n'));
      for (const [who, said] of [['the start and the queue', start], ['the turn end', end]]) if (said !== right) {
        const what = `${kind}: ${who}`;
        bad.set(kind, (bad.get(kind) ?? new Set()).add(at));
        found.set(what, [...(found.get(what) ?? []), `${moment}: ${right} in use, and it says ${said} | ${nameOf(world)}`]);
      }
    }
  } finally { readers.end(); }
  console.log(`${worlds.length} worlds at ${[...count].map(([kind, all]) => `${all} moments (${kind})`).join(', ')}; worlds with a wrong one: ${['whole', 'write', 'steps', 'both'].map(kind => `${kind} ${bad.get(kind)?.size ?? 0}`).join(', ')}`);
  assert.deepEqual([...found].map(([what, all]) => `${what}: ${all.length}, such as ${all[0]}`), []);
  if (!ofShare) return;
  // Each kind of job, each second task and each kind of write stand in the third.
  assert.deepEqual(new Set(worlds.flatMap(([, world]) => world.kinds)), new Set(Object.keys(KINDS)));
  assert.deepEqual(new Set(worlds.map(([, world]) => world.second)), new Set(Object.keys(SECOND)));
  for (const write of ['work of n returns on n', 'work of n returns at a head no pass has read', 'work of bn returns on n', 'reads of bn returns on n', 'fix of n returns on n', 'plan of n returns its plan', 'work of n is stopped', 'work of bn is stopped',
    'the chat of work of n is closed', 'a fix round of accepted of n starts on n', 'a fix round of checked of n starts on n', 'the review of returned of n starts', 'a Gn starts on #n']) assert.ok(writes.has(write), write);
});
