'use strict';

// What the owner needs from a turn reaches them whole, in the same words each time, or is named as missing (#1808 rows
// 324, 326, 327, 330 and 333, December 2026). Through the real turn-end check of a controller's chat, with replies made
// up in the shape of real ones.
//
// `right` is the answer, written before the run. To run the file on another checkout: OWNER_STEPS_ROOT=<its folder>. On
// main before this change (5db5080) every test marked red-first fails.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const ROOT = process.env.OWNER_STEPS_ROOT || path.join(__dirname, '..', '..');
const { needsYouLists } = require(path.join(ROOT, 'repo/scripts/toolkit-needs-you-list.cjs'));
const { controller, shown } = require(path.join(ROOT, 'repo/tests/support/owner-lists-fixture.cjs'));

const AGAIN = { stop_hook_active: true };
const needs = (...items) => `**Needs you:**\n${items.map((text, index) => `${index + 1}. ${text}`).join('\n')}`;
const SIGN = '**Sign in to the store:** open store.example.com.';
const listed = fx => fx.step(['list']).text.trim().split('\n');
// The words behind the last step that the stop names.
const asideOf = words => needsYouLists(`${needs(SIGN)}\n\n${words}`).flatMap(list => list.aside);

// ---- row 330: words behind the last step ----

test('red-first (row 330): what the owner needs is named by the stop, though it has the form of a report', t => {
  const fx = controller(t);
  for (const [words, named = words] of [
    ['I need a photo of the meter.'],
    ['Answer "No" if Windows wants to reset the app.'],
    ['The build is running. The code is 471.'],
    ['Wait for PR 9 before signing in.'],
    ['**On hold:**\n- The signature on the contract.', '**On hold:** - The signature on the contract.'],
  ]) {
    const stop = fx.end(`${needs(SIGN)}\n\n${words}`);
    assert.equal(stop.outcome, 'STEP_UNCLEAR', words);
    assert.ok(stop.output.reason.includes(`no step holds them: "${named}"`), `${words}: ${stop.output.reason}`);
    assert.deepEqual(listed(fx), ['N1: Sign in to the store: open store.example.com.'], 'and it is no part of the step');
  }
});

test('row 330: a report, how to answer and how to undo a landing send no turn back', t => {
  const fx = controller(t);
  fx.end(needs(SIGN));
  for (const words of ['The build is running.', 'Reply like "1A".', '**Landed:** PR 9, the lane rule. It gets the order right, and nothing in the app calls it yet. To undo it, revert that merge.']) {
    assert.notEqual(fx.end(`${needs(SIGN.replace('**Sign', '**N1: Sign'))}\n\n${words}`).outcome, 'STEP_UNCLEAR', words);
  }
});

test('red-first (row 330): a heading between two steps stays with the steps it stands over', t => {
  const fx = controller(t);
  const list = `${needs('**Sign in:** open it.')}\n\n**On the spare phone:**\n\n2. **Turn it off:** hold the button.\n3. **Take the card out:** use the pin.\n\n**On the laptop:**\n4. **Close it:** shut the lid.`;
  assert.notEqual(fx.end(list).outcome, 'STEP_UNCLEAR');
  const kept = ['N1: Sign in: open it.', 'N2: Turn it off: hold the button. (On the spare phone)', 'N3: Take the card out: use the pin. (On the spare phone)', 'N4: Close it: shut the lid. (On the laptop)'];
  assert.deepEqual(listed(fx), kept);
  assert.notEqual(fx.end(list, AGAIN).outcome, 'STEP_DROPPED');
  assert.deepEqual(listed(fx), kept, 'the same list again keeps the same steps');
});

test('red-first (row 330): a step kept before its place was read is the same step with its place', t => {
  const fx = controller(t);
  fx.end(needs('**Turn it off:** hold the button.'));
  assert.notEqual(fx.end('**Needs you:**\n\n**On the spare phone:**\n1. **Turn it off:** hold the button.').outcome, 'STEP_DROPPED');
  assert.deepEqual(listed(fx), ['N1: Turn it off: hold the button. (On the spare phone)']);
});

// Every form a needed line took: named. `quiet` ones are reports: silent.
const NAMED = {
  'what the controller needs': ['I need a photo of the meter.', 'I still need the signed form.', 'We need the serial number of the router.', "I'm waiting for the photo of the door.", 'The build is missing a certificate.', 'I can only finish it with the old phone.'],
  'a value behind a report': ['The build is running. The code is 471.', 'PR 9 merged. The code is 471.', 'The tests passed and the room is now B12.', 'The review of #7 is done. It is at counter 3.'],
  'an answer to somebody else': ['Answer "No" if Windows wants to reset the app.', 'Say "yes" when the bank calls.', 'Reply "stop" to the text message.'],
  'a wait': ['Wait for PR 9 before signing in.', 'Wait until the light is green.', 'Wait for the build.'],
  'an undo that is not of a merge': ['Undo the setting on the phone first.', 'To undo it, hold the button for ten seconds.'],
  'under a heading of a report': ['**Status:**\n- The code is 471.', '**Running now:**\n- The build. It needs the work account.', '**In progress:**\n1. Signature on the contract, page 3.', '**What changed:**\n1. Two SIM cards, not one.'],
  "under a heading of the controller's own": ['**My notes:**\n1. The code is 471.', '**What I found:**\n1. The account is locked: the bank unlocks it by phone.'],
};
const QUIET = [
  'The build is running.', 'Reply like "1A".', 'Reply "1 ok, 2A".', 'To undo it, revert that merge.', 'Undo by reverting merge commit 5db5080.', '#198 and #334: Wait for PR 504.', 'PR 8: passed.',
  'I need the review of #8 to finish first.', 'I archived the review chat of PR 9. PR 8 needed another update from main, so its tests run again.', 'The tests of #7 are green, and nothing on it is left.',
  '**Running now:**\n- The build of PR 9.\n- Review of #8, second round.', '**Landed:** PR 9, the size helper. Nothing in the app calls it yet, so staff see no change. To undo it, revert that merge.',
];
test('red-first (row 330): every form is named, and a report stays silent', () => {
  for (const [form, lines] of Object.entries(NAMED)) for (const line of lines) assert.notDeepEqual(asideOf(line), [], `${form}: ${line}`);
  for (const line of QUIET) assert.deepEqual(asideOf(line), [], line);
});
