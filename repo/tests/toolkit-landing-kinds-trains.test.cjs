'use strict';

// The trains side of keeping landings that ask the owner apart from landings that ask nobody (toolkit-landing-kinds.cjs;
// the plans are in toolkit-landing-kinds.test.cjs): what may land, join or start beside or behind an open train of the
// other kind. Red before: build and join took any mix, and a train that waits for the owner held every other landing up.

const assert = require('node:assert/strict');
const test = require('node:test');

const { green, running } = require('./support/landing-facts.cjs');
const { world, find, merge } = require('./support/landing-kinds-world.cjs');

test('an asking train is open: work that asks nobody lands beside it, joins it never, and is never built on it', t => {
  const w = world(t);
  const asking = w.board(60, [3]);
  const alone = find(w, { ready: [2], open: [60] }).result;
  assert.match(alone.next[0], /^merge #2 alone at /, JSON.stringify(alone));
  assert.equal(merge(w, { ready: [2], open: [60] }, 2), null, 'the merge step lets it through too');
  assert.match(merge(w, { ready: [5], open: [60] }, 5), /^train #60 is open, so #5 lands with a merge train, not alone \(STACK_ONTO\)\. It asks the owner: it touches "Who can sign in"/);
  assert.match(merge(w, { ready: [2, 4], open: [60], moved: true }, 2), /^#4 is ready too, so #2 lands with a merge train, not alone \(TRAIN_NEW\)\./);
  assert.equal(merge(w, { ready: [2, 5], open: [60] }, 2), null, 'one that asks is no reason to wait');
  // Two of them go as a train of their own, on main beside the asking one, which build allows with no reason given.
  const two = find(w, { ready: [2, 4], open: [60], main: running });
  assert.deepEqual([two.manifest.join, two.manifest.onto, two.manifest.members.length], [undefined, undefined, 2]);
  assert.equal(w.build('toolkit-train/t50', two.out, { open: [60] }).ok, true);
  // By hand onto or into the asking one: refused.
  const onto = w.build('toolkit-train/bad', w.manifest([2], { top: { onto: { pr: 60, branch: asking.branch, head: asking.head } } }), { open: [60] });
  assert.equal(onto.ok, false);
  assert.match(onto.problems[0], /#60 asks the owner .* and #2 asks nobody, so they land apart/);
  const join = w.join(60, [2]);
  assert.deepEqual([join.ok, join.problems[0]], [false, 'nothing joined']);
  assert.match(join.problems[1], /#60 asks the owner .* and #2 asks nobody, so they land apart/);
  assert.equal(w.f.git('rev-parse', asking.branch), asking.head, 'the train is as it was');
});

test('a train that asks nobody is open: work that asks starts behind it and never joins it', t => {
  const w = world(t);
  w.board(50, [2]);
  const { result, manifest, out } = find(w, { ready: [3], open: [50], main: running });
  assert.deepEqual([manifest.join, manifest.onto.pr], [undefined, 50]);
  assert.match(result.next[0], /^train #50 asks nobody and #3 asks the owner, so this never joins it: it starts the next train behind it$/);
  assert.equal(w.build('toolkit-train/t60', out, { open: [50] }).ok, true, 'and build takes it');
  const joined = w.join(50, [3]);
  assert.equal(joined.ok, false);
  assert.match(joined.problems[1], /#3 asks the owner .* and #50 asks nobody/);
  // Its own kind joins, as today.
  const own = find(w, { ready: [4], open: [50], main: running });
  assert.equal(own.manifest.join.pr, 50);
  assert.equal(w.join(50, [4]).ok, true);
});

test('with no list the same pull requests share trains, joins and answers as they do today', t => {
  const w = world(t, { list: null });
  const { result, manifest, out } = find(w, { ready: [2, 3], moved: true });
  assert.deepEqual([manifest.members.map(entry => entry.pr), result.plans, result.asks], [[2, 3], undefined, undefined]);
  assert.equal(w.build('toolkit-train/both', out).ok, true);
  w.board(50, [2]);
  assert.equal(find(w, { ready: [3], open: [50], main: running }).manifest.join.pr, 50);
  assert.match(merge(w, { ready: [3], open: [50] }, 3), /^train #50 is open, so #3 lands with a merge train, not alone \(STACK_ONTO\)\. Run node/);
  assert.match(w.build('toolkit-train/beside', w.manifest([3]), { open: [50] }).problems[0], /^train #50 is open, so this train would run beside it/);
  assert.equal(merge(w, { ready: [3], main: green }, 3), null);
});
