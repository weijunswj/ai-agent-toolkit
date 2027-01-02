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
const { HOLDS, KINDS, LIST, OWN, SAMPLES, TOLD, UNDO, before, cap, noticesOf, ordersAsked, readersOf } = require('./support/landing-answers.cjs');
const { controller } = require(path.join(ROOT, 'repo/tests/support/owner-lists-fixture.cjs'));
const { WHOLE_ONLY = [] } = require(path.join(ROOT, 'repo/scripts/toolkit-landing-notice.cjs'));
const { names, passes } = readersOf(ROOT);

const HARMLESS = 'a harmless landing';
// The turn end as a controller's chat meets it, with the step of LIST kept from the turn before.
const turnEnd = t => { const fx = controller(t); fx.end(LIST.trim()); return reply => fx.end(reply).outcome === 'STEP_UNCLEAR'; };

test('the rule (row 331): each harmless sentence has a sample and is silent alone, and every layout can be silent', () => {
  assert.ok(WHOLE_ONLY.length || process.env.OWNER_STEPS_ROOT);
  assert.deepEqual(WHOLE_ONLY.filter(shape => !SAMPLES.some(text => shape.test(text))).map(String), []);
  const [[, oneLine]] = HOLDS;
  assert.deepEqual(SAMPLES.filter(text => names(LIST + oneLine(cap(text)))), []);
  assert.deepEqual(HOLDS.filter(([, put]) => names(LIST + put('To undo it, revert PR 9'))).map(([layout]) => layout), []);
});

for (const kind of Object.keys(KINDS).filter(name => name !== HARMLESS && name !== OWN)) test(`red-first, the rule (row 331): what was named is named, in every layout: ${kind}`, () => {
  const was = before(kind), lost = noticesOf(kind).filter(({ reply }, at) => was(at) && !names(reply));
  assert.deepEqual([lost.length, lost.slice(0, 10).map(({ layout, text }) => `${layout}: ${text}`)], [0, []]);
});

// An ask in a sentence of its own is quiet with the harmless one where the old answer let the ask itself pass. Beyond that one
// gap is known (row 518): beside a way back told through the controller, where the old answer is quiet too with UNDO in the
// place of that way back. Both numbers stand exactly, so neither can grow unseen.
const PASSED_ALONE = 156, KNOWN_GAP = { 'it is not signed': 22 };
test(`the rule (row 331): what was named is named, in every layout: ${OWN}, but for the gap of row 518`, () => {
  const [was, alone, swapped] = [OWN, 'the same ask alone', 'the same ask beside UNDO'].map(before);
  const quiet = noticesOf(OWN).map((notice, at) => ({ ...notice, at })).filter(({ reply, at }) => was(at) && !names(reply));
  const more = quiet.filter(({ at }) => alone(at)), isGap = ({ text, at }) => TOLD.test(text) && !swapped(at);
  assert.deepEqual(more.filter(notice => !isGap(notice)).map(({ layout, text }) => `${layout}: ${text}`), []);
  const asks = more.map(({ text }) => text.split('. ').find(sentence => !TOLD.test(sentence)).toLowerCase());
  assert.deepEqual([Object.fromEntries([...new Set(asks)].map(ask => [ask, asks.filter(other => other === ask).length])), quiet.length - more.length], [KNOWN_GAP, PASSED_ALONE]);
});

test('the gap of row 518 holds no order: one beside a way back told through the controller is named, in front of it and behind it', () => {
  const told = SAMPLES.filter(text => TOLD.test(text)).map(cap);
  const texts = ['Sign it', 'Please sign it', 'You still have to sign it'].flatMap(order => told.flatMap(back => [`${back}. ${order}`, `${order}. ${back}`]));
  assert.deepEqual(texts.flatMap(text => HOLDS.filter(([, put]) => !names(LIST + put(text))).map(([layout]) => `${layout}: ${text}`)), []);
});

test('red-first, the general reader by itself (row 331): its list for a way back is the old one, and it answers every order to undo something as before', () => {
  const was = before('the general reader by itself');
  const unlike = ordersAsked().filter((order, at) => was(at) !== passes(order));
  assert.deepEqual([unlike.length, unlike.slice(0, 10)], [0, []]);
});

// Both findings of the fourth review of PR 2531, and the fourth place itself on a line under the landing.
const UNDO_A_RELEASE = ['PR 9 failed its checks. Revert the release.', 'The build is red. Undo the release.', 'The check failed on live. Undo the patch.', 'The tests are red. Revert the new version.', 'The release failed: revert the release.', 'The build is red; undo the new release.',
  'The build is running. Undo the release by 10.', 'PR 9 is green. Revert the release of PR 8.', 'PR 9 landed: the page is faster. Undo the release, then the parcel is at your desk.'];
const ON_A_LINE = ['Your tap is next; to undo it, revert PR 9 and merge PR 10', 'The contract is not signed; revert it or release PR 10', 'The bill is not paid - to undo it, revert that PR and set the version back', 'To undo it, revert it by a new PR and merge that one, but your yes is not in',
  'Live is unchanged; revert it and merge PR 10', "Live hasn't changed: revert it, merge PR 10", 'Revert it and merge that one', 'To undo it, revert it and merge that one'];
test('red-first (row 331): the turn end sends back an order to undo a release, and a second act with what stands beside it on a line under the landing', t => {
  const isNamed = turnEnd(t);
  const lines = ON_A_LINE.flatMap(said => [`**PR 9 landed:** the page is faster.\n- ${said}.`, `**Merged PR 9 (#4) as 0123abc4:**\n- ${said}.\n- ${UNDO}`]);
  assert.deepEqual([...UNDO_A_RELEASE, ...lines].filter(text => !isNamed(LIST + text)), []);
  assert.deepEqual(['The build is red. Revert that commit.', 'PR 9 landed: the page is faster. To undo it, revert the release.', '**PR 9 landed:** the page is faster.\n- To undo it, revert that merge.'].filter(text => isNamed(LIST + text)), []);
});

// The break list of that change: each place that lets words through, its plain case first, and then inputs made to get past it.
// [words, whether the turn end names them].
const on = said => `**PR 9 landed:** the page is faster. ${said}`, line = said => `**PR 9 landed:** the page is faster.\n- ${said}`;
const BREAKS = {
  'a thing behind its own words (BACK_WORDS)': [
    [on(UNDO), false], [on('To undo it, revert the new release, patch PR 10.'), true], [on('Undo the landing / release PR 10.'), true], [on('To undo it, revert both merge commits.'), false], [on('To undo it, revert that version by train PR 10.'), true],
  ],
  'a commit by its own number is a name (BACK_WORDS)': [
    [on('To undo it, revert the train, merge commit 0123abc4.'), false], [line('To undo it, revert that merge (commit 0123abc4).'), false], [line('Revert it and commit PR 10.'), true], [on('Undo it, merge commits of PR 10.'), true], [line('The bill is not paid; revert merge commit 0123abc4 and merge PR 10.'), true],
  ],
  'which reply is a landing notice (ANY_BACK, hasBack)': [
    [line('To undo it, revert PR 9 and merge PR 10.'), true], [line('Your tap is next.\n- Revert it or set the version back.'), true], [line('The lease runs out soon.\n- Undo it & commit to main.'), true],
    ['**Landed:** PR 9\n- It is faster.\n\nThe door code is with you; undo it, release PR 10.', true], ['**Merged PR 9 (#4) as 0123abc4:**\n- One box is unticked - revert it by merge PR 10.', true],
  ],
  'a second act is named outright (actsToo)': [
    [line('Live is unchanged; revert it and merge PR 10.'), true], [line('The run is green (revert it and patch PR 10).'), true], [line('CI is green. Undo it, then revert it and merge both.'), true], [on(`The build is done: undo it and set PR 10 back. ${UNDO}`), true], [line('To undo it, revert that merge - or revert it and release PR 10.'), true],
  ],
  'a number in brackets is none (actsToo, plainOf)': [
    [on('To undo it, revert PR 9 (merge 0123abc4).'), false], [line('To undo it, revert PR 9 (merge PR 10).'), true], [line('Revert it (merge commit 0123abc4) and merge PR 10.'), true], [line('The form is not signed; revert it (merge 0123abc4), release PR 10.'), true], [on('To undo it, revert PR 9 (merge 0123abc4) or train PR 10.'), true],
  ],
  // The last two are quiet as they were before (row 518): a second act in a bracket of its own, and a way back behind "so".
  'the pieces of a sentence (backsIn, JOINTS)': [
    [line('CI is green; to undo it, revert that merge.'), false], [line('CI is green, and revert it or commit it.'), true], ['**Merged PR 9 (#4) as 0123abc4:**\n- It can be undone; release PR 10.', true], [line('CI is green \u2014 undo it, merge main \u2014 your go is next.'), true], [line('CI is green: undo it (and merge PR 10).'), false], [line('CI is green, so undo it + release PR 10.'), false],
  ],
  'a told way back makes a notice (TOLD, hasBack)': [
    [on('Tell me to revert it.'), false], [line('Tell me to revert it and merge PR 10.'), true], [line('Sign the form.\n- Tell me to revert it.'), true], [line('To undo it, tell me to revert PR 9 & release PR 10.'), true], ['PR 9 is open: pay the bill.\n- Tell me to revert it.', true],
  ],
  'the general reader, as before the row (UNDO_WORDS)': [
    ['The build is red. Revert that commit.', false], ['The build is red. Undo both releases.', true], ['The build is red. Revert its patch on main.', true], ['Undo the new version.', true], ['PR 9 is green; undo each release by 10.', true],
  ],
};
test('red-first, the break list of that change (row 331), at the turn end', t => {
  const isNamed = turnEnd(t);
  assert.deepEqual(Object.entries(BREAKS).flatMap(([place, rows]) => rows.filter(([words, right]) => isNamed(LIST + words) !== right).map(([words]) => `${place}: ${words}`)), []);
});

test('the answers asked here are those of the turn end, over a part of every kind', t => {
  const isNamed = turnEnd(t);
  const some = Object.keys(KINDS).flatMap(kind => noticesOf(kind).filter((_, at, all) => at % Math.ceil(all.length / 15) === 0));
  assert.ok(some.length > 50 && some.some(({ reply }) => names(reply)) && some.some(({ reply }) => !names(reply)));
  assert.deepEqual(some.filter(({ reply }) => isNamed(reply) !== names(reply)).map(({ reply }) => reply), []);
});
