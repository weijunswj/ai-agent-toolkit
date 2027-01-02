'use strict';

// A landing notice beside an ask, at the real turn end: what was named before #1808 row 331 is named still, in every layout,
// but for the harmless landings that the row answers. The texts, the layouts and the old answers stand in
// support/landing-answers.cjs, which also says why the answer of one reader alone proves nothing.
//
// To run the file on another checkout: OWNER_STEPS_ROOT=<its folder>.

const assert = require('node:assert/strict');
const path = require('node:path');
const test = require('node:test');

const ROOT = process.env.OWNER_STEPS_ROOT || path.join(__dirname, '..', '..');
const { HOLDS, KINDS, LIST, SAMPLES, UNDO, before, cap, noticesOf, ordersAsked, readersOf } = require('./support/landing-answers.cjs');
const { controller } = require(path.join(ROOT, 'repo/tests/support/owner-lists-fixture.cjs'));
const { WHOLE_ONLY = [] } = require(path.join(ROOT, 'repo/scripts/toolkit-landing-notice.cjs'));
const { names, passes } = readersOf(ROOT);

const HARMLESS = 'a harmless landing', OWN = 'an ask in a sentence of its own beside one';
// The turn end as a controller's chat meets it, with the step of LIST kept from the turn before.
const turnEnd = t => { const fx = controller(t); fx.end(LIST.trim()); return reply => fx.end(reply).outcome === 'STEP_UNCLEAR'; };

test('the rule (row 331): each harmless sentence has a sample and is silent alone, and every layout can be silent', () => {
  assert.ok(WHOLE_ONLY.length || process.env.OWNER_STEPS_ROOT);
  assert.deepEqual(WHOLE_ONLY.filter(shape => !SAMPLES.some(text => shape.test(text))).map(String), []);
  const [[, oneLine]] = HOLDS;
  assert.deepEqual(SAMPLES.filter(text => names(LIST + oneLine(cap(text)))), []);
  assert.deepEqual(HOLDS.filter(([, put]) => names(LIST + put('To undo it, revert PR 9'))).map(([layout]) => layout), []);
});

for (const kind of Object.keys(KINDS).filter(name => name !== HARMLESS)) test(`red-first, the rule (row 331): what was named is named, in every layout: ${kind}`, () => {
  const was = before(kind), alone = kind === OWN ? before('the same without the harmless one') : () => true;
  const lost = noticesOf(kind).filter(({ reply }, at) => was(at) && alone(at) && !names(reply));
  assert.deepEqual([lost.length, lost.slice(0, 10).map(({ layout, text }) => `${layout}: ${text}`)], [0, []]);
});

test('red-first, the general reader by itself (row 331): it passes no order to undo something that it named before', () => {
  const was = before('the general reader by itself');
  const lost = ordersAsked().filter((order, at) => !was(at) && passes(order));
  assert.deepEqual([lost.length, lost.slice(0, 10)], [0, []]);
});

// Both findings of the fourth review of PR 2531, and the fourth place itself on a line under the landing.
const UNDO_A_RELEASE = ['PR 9 failed its checks. Revert the release.', 'The build is red. Undo the release.', 'The check failed on live. Undo the patch.', 'The tests are red. Revert the new version.', 'The release failed: revert the release.', 'The build is red; undo the new release.',
  'The build is running. Undo the release by 10.', 'PR 9 is green. Revert the release of PR 8.', 'PR 9 landed: the page is faster. Undo the release, then the parcel is at your desk.'];
const ON_A_LINE = ['Your tap is next; to undo it, revert PR 9 and merge PR 10', 'The contract is not signed; revert it or release PR 10', 'The bill is not paid - to undo it, revert that PR and set the version back', 'To undo it, revert it by a new PR and merge that one, but your yes is not in',
  'Live is unchanged; revert it and merge PR 10', "Live hasn't changed: revert it, merge PR 10", 'Revert it and merge that one', 'Live is unchanged; revert it and merge that one'];
test('red-first (row 331): the turn end sends back an order to undo a release, and a second act with what stands beside it on a line under the landing', t => {
  const isNamed = turnEnd(t);
  const lines = ON_A_LINE.flatMap(said => [`**PR 9 landed:** the page is faster.\n- ${said}.`, `**Merged PR 9 (#4) as 0123abc4:**\n- ${said}.\n- ${UNDO}`]);
  assert.deepEqual([...UNDO_A_RELEASE, ...lines].filter(text => !isNamed(LIST + text)), []);
  assert.deepEqual(['The build is red. Revert that commit.', 'PR 9 landed: the page is faster. To undo it, revert the release.', '**PR 9 landed:** the page is faster.\n- To undo it, revert that merge.'].filter(text => isNamed(LIST + text)), []);
});

test('the answers asked here are those of the turn end, over a part of every kind', t => {
  const isNamed = turnEnd(t);
  const some = Object.keys(KINDS).flatMap(kind => noticesOf(kind).filter((_, at, all) => at % Math.ceil(all.length / 15) === 0));
  assert.ok(some.length > 50 && some.some(({ reply }) => names(reply)) && some.some(({ reply }) => !names(reply)));
  assert.deepEqual(some.filter(({ reply }) => isNamed(reply) !== names(reply)).map(({ reply }) => reply), []);
});
