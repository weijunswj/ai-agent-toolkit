'use strict';

// What the owner must do or know is never lost or shortened in silence, and a right reply is never sent back (#1808 rows
// 321 to 323, 331, 332, 346 to 350, 353 to 355 and 364, December 2026 and January 2027). Through the real turn-end check of a controller's chat, with replies made up
// in the shape of real ones.
//
// `right` is the answer, written before the run; `main` is what main gave before this change (bc3b85a), where it differs.
// To run the file on another checkout: OWNER_STEPS_ROOT=<its folder>.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const ROOT = process.env.OWNER_STEPS_ROOT || path.join(__dirname, '..', '..');
const HERE = !process.env.OWNER_STEPS_ROOT;
const { needsYouLists } = require(path.join(ROOT, 'repo/scripts/toolkit-needs-you-list.cjs'));
const { OwnerSteps, lineOf } = require(path.join(ROOT, 'repo/scripts/toolkit-owner-steps.cjs'));
const { WHOLE_ONLY = [] } = require(path.join(ROOT, 'repo/scripts/toolkit-landing-notice.cjs'));
const { isOwnWords } = require(path.join(ROOT, 'repo/scripts/toolkit-own-words.cjs'));
const merges = require(path.join(ROOT, 'repo/scripts/toolkit-needs-you-merge.cjs'));
const { heldAs } = require(path.join(ROOT, 'repo/scripts/toolkit-owner-held-steps.cjs'));
const { NOW, SESSION, iso } = require(path.join(ROOT, 'repo/tests/support/owed-check-fixture.cjs'));
const { controller } = require(path.join(ROOT, 'repo/tests/support/owner-lists-fixture.cjs'));
const { gapsIn } = require('./support/merge-item.cjs');

const AGAIN = { stop_hook_active: true };
const needs = (...items) => `**Needs you:**\n${items.map((text, index) => `${index + 1}. ${text}`).join('\n')}`;
const SIGN = '**Sign in to the store:** open store.example.com.';
const listed = fx => fx.step(['list']).text.trim().split('\n');
const asideOf = words => needsYouLists(`${needs(SIGN)}\n\n${words}`).flatMap(list => list.aside);
const word = words => (asideOf(words).length ? 'named' : 'silent');
const outcomeOf = result => (/^STEP_/.test(result.outcome) ? result.outcome : 'passes');
const own = (...items) => t => { const fx = controller(t); fx.end(needs(...items)); return fx; };

// ---- rows 331 and 347: the notice of a landing ----

const UNDO = 'To undo it, revert that merge.';
// How Toolkit's own notice ends (toolkit-cloud-workflows-land.cjs).
const WAYS_OUT = '; to hold this repository on one Toolkit commit, set its TOOLKIT_REF variable; to stop automatic landings, merge an Off switch (refresh governance)';
const landed = middle => `**Landed:** PR 8, the lamp rule. ${middle} ${UNDO}`;

test('red-first (rows 331, 347): a landing notice with its effect and its undo sends no turn back', t => {
  const fx = own(SIGN)(t);
  for (const notice of [
    landed('The page no longer jumps.'), landed('The list now shows the title instead of the number.'),
    '**Landed:** PR 8 (Toolkit 3.1.0), merged as 0123abc4. It keeps the price. To undo it, revert the merge.',
    'PR 8 landed under task auto-merge as 0123abc. Older copies must update first. Undo by reverting 0123abc.',
    '**Landed:**\n- PR 8: the page no longer jumps.\n- PR 9: a line keeps its price instead of losing it.\n- To undo: revert either merge.',
    '**Landed:** PR 8. The list no longer shows old quotes.\n\nTo undo it, revert that merge.',
  ]) assert.equal(outcomeOf(fx.end(`${needs(SIGN.replace('**Sign', '**N1: Sign'))}\n\n${notice}`)), 'passes', notice);
  assert.deepEqual(listed(fx), ['N1: Sign in to the store: open store.example.com.'], 'and it is no part of the step');
});

test('rows 331, 347: an order in a landing notice is named, wherever it stands', t => {
  const fx = own(SIGN)(t);
  for (const [notice, named = notice] of [
    [landed('Order a second SIM card.')], [`${landed('The page no longer jumps.')} Sign in again.`],
    [`${landed('The page no longer jumps.')}\nThe code is 471.`, 'The code is 471.'],
    [`${landed('The page no longer jumps.')}\n\nBring the grey key.`, 'Bring the grey key.'],
  ]) {
    const stop = fx.end(`${needs(SIGN.replace('**Sign', '**N1: Sign'))}\n\n${notice}`);
    assert.equal(outcomeOf(stop), 'STEP_UNCLEAR', notice);
    assert.ok(stop.output.reason.includes(`no step holds them: "${named}"`), `${notice}: ${stop.output.reason}`);
  }
});

// What is harmless in a notice by what it is: silent, where main named it.
const HARMLESS = [
  'The page no longer jumps.', 'Drafts no longer carry old prices, and a typed price survives.', 'A box no longer covers the button; the menu stays open instead.', 'The button now says "Sign in again" instead of "Retry".',
  'It lands with no change to the app, instead of the old way.', "You won't see any change.", 'It makes Toolkit 3.1.0 the oldest version, so older copies must update first.', 'It came through train PR 9, merged as 0123abc4.',
  // The notice of PR 2528 and the other right notices that main sent back, in made-up words.
  'The hall file now asks every computer for Toolkit 3.1.0 or newer (it was 3.0.0), and older copies update themselves.', 'Live is unchanged.', "Live hasn't changed.",
  "Its two required checks (press count and `night`) now run once per commit, and the press count fails when a job it waits for didn't pass.", 'A lamp that staff move, copy or reset keeps its place, so there are fewer names to type.', 'The check had said it would wait for your typed merge, but the merge hold let it through without a card.',
  'The programme file now asks every computer to run Toolkit 3.1.0 or newer.', 'It needs Toolkit 3.1.0 or newer on every computer.', 'It brings in PRs 5, 6 and 7 (Toolkit 3.1.0).', 'A computer on an older Toolkit must update before it can write records.',
];
// What holds something for the owner, or may: named, as on main.
const ASKED = [
  'Order SIM cards too.', 'Please sign in again.', 'You must sign in again.', 'You now need to sign in again.', 'The code is 471.', 'The new pin is sunflower.', 'The old phone must be handed in.', 'The meter must go back to the shop.',
  'Nothing changes until you restart the app.', 'Nothing changes before you restart the app.', 'I need your signature on the form.', 'The form needs a signature.', 'The old key stops working on Friday.', 'The shop closes at 6 pm.',
  'Ring the bank about it.', 'Return keys no longer needed to the desk.', 'Note: the old card is dead.', 'If Save is missing, reload the page.', 'On your phone, open Settings.',
  'The page is faster, so order the card.', 'The page is faster, and you sign in again.', 'The page is faster (sign in again first).', 'One thing: order SIM cards.', 'The rest is up to you.', 'Can you order the card?',
  'A photo of the meter is needed.', 'The new lamp lives at lamp.example.com.', 'Do not close the old window.', 'The owner must sign the form.', 'Undo the setting on the phone first.', 'Everything works; order the card.', 'Buy bulbs.',
  'Bestellen Sie die Karte.', 'Order lamps now from the shop.', 'Reply "yes" to the text from the bank.', 'Your card must be renewed.',
  'The number of the shop is 5550100.', 'You will see it after you restart.', 'Changes show up when you restart the app.', 'You may have to sign in again.', 'To see it, restart the app.', 'It needs a restart.',
  // Orders that a name, "now" or "no longer" beside them made look like a statement.
  'Call the bank now about the old card.', 'Sign the new contract now online.', 'Pay the last bill now online.', 'Restart the app now yourself.', 'Call James about the old card.', 'Tell Thomas about the new price.', 'Check invoices against the new list.',
  'Buy bulbs plus a spare lamp.', 'Check also settings on the phone.', 'Keep the old phone no longer than needed.', 'If it beeps, call James about the lamp.', 'Reset routers now manually.',
  // Needs, waits, days and codes beside a word of the change.
  'It only needs a signature.', 'The contract also needs a signature.', 'The contract now needs a signature.', 'The store account also needs a new password.', 'The backup stays off until you approve it in the store.', 'Nothing ships until you test it on the phone.',
  'It is ready for you to test on the phone.', 'It turns on when you sign in again.', "The app's certificate expires tomorrow.", 'The old app stops working on Friday.', 'The invoice for the app is due on Friday.', 'The test phone must go back to the shop.',
  'The `STORE_KEY` value must match the new one.', 'The new PIN 4471 works on every phone.', 'The code 4471 opens the new page.', 'For you: the signature on the contract.', 'To do: the router in the hall.', 'Effect: your signature on the form.', 'Effect: a second SIM card for the hall.',
  'The second signature comes from you.', 'The rest is done by you in the store.',
  // Told by a name or a verb that nobody can tell from an order: one more reply, never a lost step.
  'Save, Print and Share work on a phone.', 'Logout now asks first.', 'You no longer need to sign in twice.', 'Floor lines now state the size.',
];
test('red-first (rows 331, 347): what is harmless in a landing notice stays silent', () => {
  assert.deepEqual(HARMLESS.filter(middle => word(landed(middle)) !== 'silent'), []);
});

test('red-first (row 350): what a landing notice asks, gives or leaves for the owner is named', t => {
  assert.deepEqual(ASKED.filter(middle => word(landed(middle)) !== 'named'), []);
  const fx = own(SIGN)(t);
  for (const middle of ['Call the bank now about the old card.', 'It only needs a signature.', 'The backup stays off until you approve it in the store.', 'The new PIN 4471 works on every phone.', "The app's certificate expires tomorrow."]) {
    assert.equal(outcomeOf(fx.end(`${needs(SIGN.replace('**Sign', '**N1: Sign'))}\n\n${landed(middle)}`)), 'STEP_UNCLEAR', middle);
  }
});

// ---- rows 353 and 354: what the harmless words of a notice hid, and a notice under a heading ----

const under = (head, ...lines) => [head, ...lines.map(line => `- ${line}`), `- **Undo:** ${UNDO}`].join('\n');
const beside = line => `${landed('It is faster.')}\n${line}`;
const HEAD = 'Merged PR 8 (#4) as 0123abc4:';
// Each place that leaves something of a notice off, and new wordings that meet it: [reply, right, what main gave (a422a4c)].
const PLACES = {
  'that nothing will be seen (row 353)': [
    [landed("Until the app is restarted, you won't see any change."), 'named', 'silent'], [landed("If you do not sign in again, you won't see any change."), 'named', 'silent'],
    [landed("Once the router is reset, you won't see any change."), 'named', 'silent'], [landed("Assuming you sign in again, you won't see any change."), 'named', 'silent'],
    [landed("As long as the lamp is on, you won't see any change."), 'named', 'silent'], [landed("You won't see any change; reset the router."), 'named', 'named'],
    [landed('Until the app is restarted, older copies must update first.'), 'named', 'silent'], [landed('Until the form is signed, the page no longer jumps.'), 'named', 'silent'],
    [landed("Pending a restart of the app, you won't see any change."), 'named', 'silent'], [landed("On condition that the form is signed, you won't see any change."), 'named', 'silent'],
    [landed("A restart is due, and you won't see any change."), 'named', 'silent'], [landed("In case the app was closed, you won't see any change."), 'named', 'silent'], [landed("Barring a restart, you won't see any change."), 'named', 'silent'],
    [landed("Nothing in the app calls it yet, so you won't see any change."), 'silent', 'silent'], [landed("The page loads pending rows first, so you won't see any change."), 'silent', 'silent'],
    [landed("The switch is still off, so you won't see any change."), 'silent', 'silent'],
  ],
  'a change told with "no longer" or "instead" (row 353)': [
    [landed('Dismiss the old alert instead.'), 'named', 'silent'], [landed('Bypass the old lock instead.'), 'named', 'silent'], [landed('Dismiss alerts no longer needed.'), 'named', 'silent'],
    [landed('Focus the camera instead.'), 'named', 'silent'], [landed('Compress the photos instead.'), 'named', 'silent'], [landed('Witness the form instead.'), 'named', 'silent'],
    [landed('The page is faster. Guess the size instead.'), 'named', 'silent'], [landed('The old link no longer works after Friday.'), 'named', 'silent'],
    [landed('The old link no longer works after 3 January.'), 'named', 'silent'], [landed('The shop no longer opens on 2027-01-03.'), 'named', 'silent'],
    [landed('The old pass no longer opens the door from March.'), 'named', 'silent'], [landed('The bank no longer sends letters after the 3rd.'), 'named', 'silent'],
    [landed('The lamp no longer works, so buy one.'), 'named', 'named'], [landed('Pending a signature, the hall no longer opens.'), 'named', 'silent'],
    ...['in 2 days', 'in two weeks', 'within a week', 'after 48 hours', 'after Christmas', 'on 3/1/2027', 'on 03.01.2027', 'after Fri', 'on Sundays', 'this evening', 'in early January', 'by the end of March', 'in a fortnight', 'during May', 'every Mon', 'in a few days'].map(day => [landed(`The old link no longer works ${day}.`), 'named', 'silent']),
    [landed('The files are freed at once instead of after 2 days.'), 'silent', 'silent'], [landed('The lock no longer stays for a day after Windows refuses.'), 'silent', 'silent'], [landed('A date no longer shows as 2026-12-01.'), 'silent', 'silent'], [landed('The list no longer sat behind the box.'), 'silent', 'silent'],
    [landed('Bus the kids to school instead.'), 'named', 'silent'], [landed('Gas the car up instead.'), 'named', 'silent'], [landed('Witness forms instead.'), 'named', 'silent'], [landed('Assess the roof loads instead.'), 'named', 'silent'], [landed('Assess team needs instead.'), 'named', 'named'],
    [landed('Bus stops no longer jump on the map.'), 'silent', 'silent'], [landed('Compass marks no longer turn.'), 'silent', 'silent'], [landed('Regress runs no longer count.'), 'silent', 'silent'], [landed('Focus no longer jumps to the top.'), 'silent', 'silent'],
    [landed('Business cards show the title instead of the number.'), 'silent', 'silent'], [landed('Progress is shown as a bar instead of a number.'), 'silent', 'silent'], [landed('Lists no longer jump.'), 'silent', 'silent'],
  ],
  'a harmless phrase beside or around an ask (row 331)': [
    // The ten steps that the first review of PR 2531 found silent, and others of their kinds.
    ...['The new build must be installed on a phone.', 'The release has to be opened once on a phone.', 'Toolkit must be set up on a computer by hand.', 'The plan must be read on a computer.', 'Two checks (open the page and tap Save) are left.', 'Both tests (restart the app and sign in) are open.', 'Two jobs (pay the bill and water the plants) are open.', 'You now see the bill to pay.', 'You now see one thing left to do.',
      'The list on a phone waits until the form is in.', 'The list shows on a phone, and two lamps are left.', 'The lid is still to be closed, and the list shows on a phone.', 'The list shows on a phone after you pay.', 'The list, which ends tomorrow, shows on a phone.', 'Its two checks (buy a lamp) now run.', 'Its two checks (buy bulbs) now run.', 'Both tests (the form needs a signature) pass.', 'Its two checks (the form is yours) now pass.', 'Its two checks (pay by Friday) now pass.',
      'You now see two boxes to tick.', 'You now see which lamp is broken.', 'You now see it after a restart.', 'You now see one line: pay it.', 'The hold let it through without a card, and the form is still to be signed.', 'It asks every computer for Toolkit 3.1.0 by hand.'].map(text => [landed(text), 'named', 'named']),
    ['**PR 9 landed:** the page is faster. Undo it and tell me.', 'named', 'named'], ['**Landed:** PR 8. Revert it and ask me.', 'named', 'named'], ['**Landed:** PR 8. To undo it, tell me to revert PR 8 and tell me the code.', 'named', 'named'], ['**Landed:** PR 8. Tell me and undo it.', 'named', 'named'],
    // Right words that cost one reply, as on main: no real notice needs them, and each has a phrase that may stand beside an ask.
    ...['Its two checks (click budget and `lint`) now run once per commit.', 'You now see the title of each task.', 'The title shows on a phone.', 'Live stays as it is.'].map(text => [landed(text), 'named', 'named']), ['**Landed:** PR 8. Just tell me to undo it.', 'named', 'named'], [landed('Its two checks (lamps and night) now pass.'), 'silent', 'silent'],
  ],
  'an ask in words that stand on no list, beside a phrase that had been harmless (row 331)': [
    // The notices that the second review of PR 2531 found silent here and named on main.
    ...[
      'The login on a phone is still open.', 'The next step is a login on a phone.', 'The last step is on a phone.', 'It takes one tap on a phone.', 'It takes a login on a phone to see the page.',
      'It starts with a tap on a phone.', 'It awaits a tap on a phone.', 'It awaits your tap on a phone.', 'It asks for a login on a phone.', 'A login on a phone turns it on.',
      'Your tap on a phone starts it.', 'The new login is done on a phone.', 'It goes live with your login on a phone.', 'On a computer, the app asks for the old login.', 'The form opens on a phone and asks for your name.',
      'The form on a phone is unsigned.', 'The form on a phone is not signed.', 'The form on a phone is not filled in.', 'The new app is not installed on a phone.', 'No one has run it on a phone yet.',
      'The old login on a phone ends soon.', "A second login on a phone is the owner's.", 'You now see the form awaiting your signature.', 'You now see one form awaiting a signature.', 'You now see the button for your OK.',
      'You now see the button for the next step.', 'You now see a button for your approval.', 'You now see the next step in the box.', 'You now see two questions for you.', 'You now see two open questions in the box.',
      'You now see the two questions in the box below.', 'You now see one line asking for your name.', 'You now see one open step at the top.', 'You now see one step at the top.', 'You now see the unpaid bill at the top.',
      'You now see the unsigned form at the top.', 'You now see the form, unsigned.', 'You now see the form with room for your signature.', 'You now see a warning about the old login.', 'You now see an error about the old login.',
      'You now see all tasks waiting on you.', 'You now see every open question.', 'You now see the merge box for PR 10.', 'You now see the box for PR 10, for your tap.', 'Once again, the page shows on a phone for those who log in.',
      'The page shows on a phone once more staff log in.', 'Once more rows are in, the page shows on a phone.', 'The page shows on a phone once and the router is off.', 'The bill comes once, on a phone.', 'The code shows on a phone once.',
      'The run ends when a job it waits for gets your OK.',
    ].map(text => [landed(text), 'named', 'named']),
    ...[
      'Tell me to revert it or to merge PR 10.',
    ].map(text => [`**Landed:** PR 8. ${text}`, 'named', 'named']),
    // The sentence right behind the landing's colon, and the one behind the way back.
    ...['**PR 9 landed:** your tap on a phone starts it. To undo it, revert that merge.', '**PR 9 landed:** the page is faster. To undo it, revert that merge. It awaits your tap on a phone.', '**PR 9 landed:** the page is faster. To undo it, revert that merge. The run ends when a job it waits for gets your OK.'].map(text => [text, 'named', 'named']),
  ],
  'the ten that the second review would not hold a landing for (row 331)': [
    ...[
      'Both checks (ask Alice) now run.', 'Both checks (phone Alice) now run.', 'Both checks (order bulbs) now run.', 'Its two jobs (empty bins and lock doors) now run.', 'The hold let it through without a card, and PR 10 comes with one.',
      'The hold let it through without a card, which the next one asks for.',
    ].map(text => [landed(text), 'named', 'named']),
    ...[
      'Tell me to undo both or one of them.', 'Tell me to revert this one or that one.', 'Tell me to undo PR 9 or PR 10.', 'Ask me to undo it by the new version.',
    ].map(text => [`**Landed:** PR 8. ${text}`, 'named', 'named']),
  ],
  'right words that cost one reply since a way back has to be one from end to end (row 331)': [
    ['**PR 9 landed:** the page is faster. The page is small; to undo it, tell me to revert PR 9.', 'named', 'named'],
    ...['To undo it, revert that PR and set the version back.', 'To undo it, revert it by a new PR and merge that one.', 'To undo it, revert 0123abc4, merge commit of PR 9.'].map(text => [`**PR 9 landed:** the page is faster. ${text}`, 'named', 'silent']),
  ],
  'a second act in the way back (row 331)': [
    ...['revert it and merge PR 10', 'revert it, merge PR 10', 'revert it or release PR 10', 'revert it & merge PR 10', 'revert it / merge PR 10', 'revert it and you can merge PR 10', 'revert it by merge PR 10', 'merge PR 10 to undo it', 'undo it and set PR 10 back', 'revert it and patch PR 10', 'revert it and commit it', 'revert it; merge PR 10', 'revert it (merge PR 10)'].map(back => [`**PR 9 landed:** the page is faster. To undo it, ${back}.`, 'named', 'silent']),
    ...['revert it and merge PR 10', 'revert it or release PR 10', 'undo it and set PR 10 back'].map(back => [`**PR 9 landed:** the page is faster; ${back}. ${UNDO}`, 'named', 'silent']),
  ],
  'the ways back that Toolkit prints and controllers write (row 331)': [
    ...['revert that merge', 'revert that merge in a pull request', 'revert the merge', 'revert the merge commit 0123abc4', 'revert merge 0123abc4', 'revert commit 0123abc4', 'revert that PR', 'revert PR 9', 'revert that train', 'revert the merge train', 'revert the landing', 'revert the release', 'revert the merge commit and the release', 'revert the PR, the merge and the release', 'revert one or both merges', 'revert either merge', 'revert it by a new release'].map(back => [`**PR 9 landed:** the page is faster. To undo it, ${back}.`, 'silent', 'silent']),
    [`**Landed owner/a#9: its Toolkit copies (a.yml, b.yml) now match Toolkit main at 0123abc4, under this repository's task auto-merge. To undo it, revert that merge in a pull request${WAYS_OUT}.**`, 'silent', 'silent'],
    ["Auto-merge notice: PR #9 landed (merge 0123abc4). It is safe to land alone: this repository's programme file (toolkit-programme.json) is brought up to date, with min_toolkit 3.1.0. To undo it, revert that merge in a pull request.", 'silent', 'silent'],
  ],
  'a line that starts with a pull request (row 353)': [
    [beside('- PR 9 is open: the last tap is yours.'), 'named', 'silent'], [beside('- PR 9 is open, and the last tap is yours.'), 'named', 'silent'], [beside('- PR 9 is on hold: the invoice is due on 3 January.'), 'named', 'silent'],
    [beside('- PR 9: the last tap is yours.'), 'named', 'silent'], [beside('- [PR 9](https://example.com/9) is open: the hall is dark.'), 'named', 'silent'], [beside('- PRs 8 and 9 are open: the hall is dark.'), 'named', 'silent'],
    [beside('- PR 9 is merged: the last tap is yours.'), 'named', 'silent'], [beside('- PR 9 is not merged: the form is unsigned.'), 'named', 'silent'], [beside('PR 9 has not landed: the hall is dark.'), 'named', 'silent'],
    [beside('- PR 9 stopped: the hall is dark.'), 'named', 'silent'],
    [beside('- PR 9 merged as well: the page no longer jumps.'), 'silent', 'silent'], [beside('- PR 8: the page no longer jumps.'), 'silent', 'silent'],
  ],
  'a line on another pull request that asks, gives a day or tells of something else (row 364)': [
    ...['- PR 9 is merged after your tap.', '- PR 9 is open, and the invoice is due on 3 January.', '- PR 9 merged, but the hall is dark.', '- PR 9 is merged tomorrow: the page is faster.', '- PR 9 waits for your tap.', '- PR 9 is merged once you reply.', '- PR 9 is on hold for the landlord.', '- Issue 9 stays open until Friday.', '- PR 9 closed; the lease ends next week.', '- PR 9 needs a signature.', '- PR 9 is open until the form is signed.', '- PR 9 merged too. The invoice is due on 3 January.', '- #9 is open, and the meter is out.', '- Also, PR 9 is open, but James is ill.'].map(line => [beside(line), 'named', 'silent']),
    [landed('PR 9 is open, and the invoice is due on 3 January.'), 'named', 'silent'],
    ...['- PR 9 is open.', '- PR 9 is still in review.', '- PR 9 landed too: the title shows again.', '- PR 9 waits for its checks.', '- PR 9 is blocked on its review.', '- PR 9 is on hold for PR 10.', '- PR 9 was closed.', '- PR 9 is a draft.', '- PR 9 is open: its review runs.', '- PR 9 is open, green and reviewed.', '- PR 9 is open, and its tests pass.', '- PR 9 is in review, and CI is green.', '- PR 9 merged on your tap.', '- PR 9 waits until its review ends.'].map(line => [beside(line), 'silent', 'silent']),
  ],
  'a line under a heading that says what landed (row 354)': [
    [under('Merged PR 8 as 0123abc4:', "**Effect:** the split that broke PR 7 won't happen again."), 'silent', 'named'],
    [under(`**${HEAD}**`, "**Effect:** the split that broke PR 7 won't happen again.", '**Not watched yet:** the build image itself, now a row on #9.'), 'silent', 'named'],
    [under('Merged PR 8 as 0123abc4, you must sign in again:', 'The page is faster.'), 'named', 'named'], [under('Merged PR 8, and order bulbs:', 'The page is faster.'), 'named', 'named'],
    [under('Merged PR 8 as 0123abc4, one tap left:', 'The build image is a row on #9.'), 'named', 'silent'], [under('Landed PR 8, still to be done by you:', 'The build image is a row on #9.'), 'named', 'silent'],
    [under(HEAD, 'The bill is unpaid.'), 'named', 'named'], [under(HEAD, 'The page is faster.', 'Sign the form of PR 9.'), 'named', 'named'], [under(HEAD, 'PR 9 is open: the last tap is yours.'), 'named', 'silent'],
    [under(HEAD, 'The page waits until the form is signed.'), 'named', 'named'], [under(HEAD, '**Not done:** the phone test, which only the owner can do.'), 'named', 'named'],
  ],
  'a report whose first word ends in ss, or is focus (row 353)': [
    ...['Across the three runs, nothing failed.', 'Stress tests passed twice.', 'Regress runs passed.', 'Stress test failed once.'].flatMap(text => [[text, 'silent', 'silent'], [`The build is green. ${text}`, 'silent', 'silent'], [landed(text), 'silent', 'silent']]),
    ...['Focus stays on the box after a save.', 'Focus moved to the first field.', 'Focus is kept on the box.', 'CSS files load first.', 'Less memory is used.', 'Stress tests run each night.', 'Witness names are kept.'].map(text => [landed(text), 'silent', 'silent']),
    ...['Dismiss alerts raised by CodeQL.', 'Dismiss closed alerts.', 'Assess moved rows.', 'Assess what is open.', 'Toss it now.', 'Assess tests passed by the shop.'].map(text => [landed(text), 'named', 'silent']),
  ],
  'a line outside a notice, by the reader the notices share (row 353)': [
    ['The build is running. Dismiss the old alert.', 'named', 'named'], ['PR 9 passed its review. Focus the camera on it.', 'named', 'named'], ['The build is running. PR 9 is green, and the last tap is yours.', 'named', 'silent'],
    ['**Running now:**\n- PR 9: green, the last tap is yours.', 'named', 'silent'], ['PR 9 is not merged: the form is unsigned.', 'named', 'silent'], ['PR 9 gets merged: the form is unsigned.', 'named', 'silent'],
    ['The build is running. Discuss the bill with Dan.', 'named', 'named'],
    ['The build is running. Business rules moved to PR 9.', 'silent', 'silent'], ['PR 9 merged: the page is faster.', 'silent', 'silent'], ['Tests pass on PR 9.', 'silent', 'silent'],
  ],
};
for (const [place, replies] of Object.entries(PLACES)) test(`red-first: ${place}`, () => {
  assert.deepEqual(replies.filter(([reply, right]) => word(reply) !== right).map(([reply]) => reply), []);
});

test('red-first (rows 353, 354): the turn end itself names the ask and lets the heading pass', t => {
  const fx = own(SIGN)(t);
  for (const [reply, right] of [
    [beside('- PR 9 is open: the last tap is yours.'), 'STEP_UNCLEAR'], [landed("Until the app is restarted, you won't see any change."), 'STEP_UNCLEAR'], [landed('Dismiss the old alert instead.'), 'STEP_UNCLEAR'],
    [under(HEAD, "**Effect:** the split that broke PR 7 won't happen again."), 'passes'], [under('Merged PR 8, sign in again:', 'The page is faster.'), 'STEP_UNCLEAR'],
  ]) assert.equal(outcomeOf(fx.end(`${needs(SIGN.replace('**Sign', '**N1: Sign'))}\n\n${reply}`)), right, reply);
});

test('red-first (rows 331, 364): the turn end lets the notice of PR 2528 pass, a way back told as an ask too, and names the line beside it', t => {
  const fx = own(SIGN)(t);
  const notice = 'PR 8 is merged: the hall file now asks every computer for Toolkit 3.1.0 or newer (it was 3.0.0), and older copies update themselves. To undo it, revert merge commit 0123abc.';
  for (const [reply, right] of [
    [notice, 'passes'], ['PR 8 landed by itself: the lamp is steadier. To undo it, tell me to revert PR 8.', 'passes'], ['PR 8 landed: the lamp is steadier. Live is unchanged; to undo it, revert merge commit `0123abc`.', 'passes'],
    [`${notice}\n- PR 9 is open.`, 'passes'], [`${notice}\n- PR 9 is merged after your tap.`, 'STEP_UNCLEAR'], [`${notice}\n- PR 9 is open, and the invoice is due on 3 January.`, 'STEP_UNCLEAR'],
    ...['The new build must be installed on a phone.', 'Two checks (open the page and tap Save) are left.', 'You now see the bill to pay.'].map(step => [notice.replace('themselves.', `themselves. ${step}`), 'STEP_UNCLEAR']), ['**PR 8 landed:** the page is faster. Undo it and tell me.', 'STEP_UNCLEAR'],
    [notice.replace('themselves.', 'themselves. Sign in again.'), 'STEP_UNCLEAR'], ["PR 8 landed: the lamp is steadier. It isn't live until Wednesday's update. To undo it, revert that merge.", 'STEP_UNCLEAR'],
  ]) assert.equal(outcomeOf(fx.end(`${needs(SIGN.replace('**Sign', '**N1: Sign'))}\n\n${reply}`)), right, reply);
});

test('red-first (row 331): the turn end names an ask of the owner in words that stand on no list', t => {
  const fx = own(SIGN)(t), end = text => outcomeOf(fx.end(`${needs(SIGN.replace('**Sign', '**N1: Sign'))}\n\n${text}`));
  const asks = [
    'It awaits your tap on a phone.', 'Your tap on a phone starts it.', 'It goes live with your login on a phone.', 'You now see two questions for you.',
    'You now see all tasks waiting on you.', 'You now see the form awaiting your signature.', 'You now see the button for your OK.', 'You now see the box for PR 10, for your tap.',
    'The run ends when a job it waits for gets your OK.', 'The login on a phone is still open.', 'The next step is a login on a phone.', 'It takes one tap on a phone.',
    'The form on a phone is not signed.', 'The new app is not installed on a phone.', 'You now see two open questions in the box.', 'You now see the next step in the box.',
  ].map(words => `PR 9 landed: the page is faster. ${words} To undo it, revert merge commit abc1234.`);
  assert.deepEqual([...asks, '**PR 9 landed:** the page is faster. Tell me to revert it or to merge PR 10.'].filter(text => end(text) !== 'STEP_UNCLEAR'), []);
});

// An ask in one sentence with the way back told through the controller, and one in letters of another script (the third review of
// PR 2531 found both silent).
test('red-first (row 331): the turn end names an ask joined to a harmless sentence, in any script', t => {
  const fx = own(SIGN)(t), end = text => outcomeOf(fx.end(`${needs(SIGN.replace('**Sign', '**N1: Sign'))}\n\n**PR 9 landed:** the page is faster. ${text}`));
  const told = [
    'Tell me to revert it; your tap is next.', 'Tell me to revert it, and your yes merges PR 10.', 'Tell me to revert it; two taps are left.', 'Tell me to revert it, but the contract is not signed.', 'Tell me to revert it; the bill is not paid.',
    'Tell me to revert it; PR 10 waits for your tap.', 'Tell me to revert it; PR 10 awaits you.', 'Tell me to revert it; the next step is a login.', 'Tell me to revert it - your tap is next.', 'Tell me to revert it (your tap is next).', 'To undo it, tell me to revert PR 9; your tap is next.',
    'To undo it, tell me to revert PR 9; one box is not ticked.', 'To undo it, tell me to revert PR 9, but your yes is not in.', 'Two taps are left; to undo it, tell me to revert PR 9.', 'The form is not signed; tell me to revert it.', 'Your tap is next - tell me to revert it.',
  ];
  const scripts = ['\u8bf7\u7b7e\u5b57', '\u043f\u043e\u0434\u043f\u0438\u0448\u0438\u0442\u0435'].flatMap(ask => [
    `Tell me to revert it ${ask}.`, `To undo it, tell me to revert PR 9 ${ask}.`, `${ask}; tell me to revert it.`, `Live is unchanged ${ask}. ${UNDO}`, `The programme file now asks every computer for Toolkit 3.1.0 or newer ${ask}. ${UNDO}`,
  ]);
  const acts = ['Live is unchanged; revert it and merge PR 10.', "Live hasn't changed: revert it, merge PR 10. To undo it, revert that merge."];
  assert.deepEqual([...told, ...scripts, ...acts].filter(text => end(text) !== 'STEP_UNCLEAR'), []);
});

// The rule, asked of every shape that is harmless only as a whole sentence (WHOLE_ONLY): alone it is silent, and with an ask in
// front of it, behind it or in brackets the shape counts for nothing, at each joint the reader knows and at others, in any script:
// it is named, but where the general reader lets the whole sentence pass as it stands (row 518). A shape added there with no
// sample here fails, so the next one is asked the same.
const SAMPLES = [
  'tell me to revert it', 'to undo it, tell me to revert PR 9', 'live is unchanged', "live hasn't changed", 'the programme file now asks every computer for Toolkit',
  "Toolkit's check had said this PR would wait for your typed merge, but the merge hold let it through without a card", 'a line that staff put back, copy or reset keeps its place and gets its price again, so there are fewer prices to retype',
  "its two required checks (click budget and `lint`) now run once per commit, and the click budget fails when a job it waits for didn't pass",
];
const wide = text => text.replace(/[a-z0-9]/gi, letter => String.fromCodePoint(letter.codePointAt(0) + 0xFEE0));
const BESIDE = ['your tap is next', 'it is not signed', '\u8bf7\u7b7e\u5b57', '\u043f\u043e\u0434\u043f\u0438\u0448\u0438\u0442\u0435', wide('sign it'), wide('2'), 'revert it and merge PR 10', 'revert it & release PR 10'];
const JOINED = ['; ', ': ', ', and ', ', but ', ', so ', ', which ', ', to ', ', ', ' - ', ' \u2013 ', ' \u2014 ', ' / ', '/', ' ', '', ' and ', ' | ', '\u2026 ', '\u3002', '\uff0c', '\uff1b', ' \u2192 ', '\u00b7 '];
const asNotice = text => `**PR 9 landed:** the page is faster. ${text[0].toUpperCase()}${text.slice(1)}. ${UNDO}`;
test('the rule (row 331): each harmless sentence has a sample, and alone it is silent', () => {
  assert.ok(WHOLE_ONLY.length || !HERE);
  assert.deepEqual(WHOLE_ONLY.filter(shape => !SAMPLES.some(text => shape.test(text))).map(String), []);
  assert.deepEqual(SAMPLES.filter(text => word(asNotice(text)) !== 'silent'), []);
});
for (const text of SAMPLES) test(`red-first, the rule (row 331): with an ask at any joint it counts for nothing: ${text.slice(0, 40)}`, () => {
  const forms = BESIDE.flatMap(ask => [...JOINED.flatMap(joint => [text + joint + ask, ask + joint + text]), `${text} (${ask})`, `(${ask}) ${text}`, `${text} "${ask}"`, `${ask}; ${text}; ${ask}`]);
  assert.deepEqual(forms.filter(form => word(asNotice(form)) !== 'named' && !isOwnWords(`PR 9 landed: the page is faster. ${form}.`, { after: true, landed: true })).slice(0, 10), []);
});

// ---- rows 321 to 323: what the owner is asked outside the list ----

const box = (ask, ...labels) => ({ type: 'assistant', sessionId: SESSION, timestamp: iso(NOW), message: { role: 'assistant', content: [{ type: 'tool_use', id: 'toolu_box', name: 'mcp__ccd_turn__wrap_up', input: { ask, actions: labels.map(label => ({ label })), recap: 'x' } }] } });
// What the stop of a chat says of a reply, or ''. `asked` is the app's box before it.
const stopOf = (fx, reply, asked = null) => fx.end(reply, {}, asked).output?.reason ?? '';
const COLOUR = '**Question: Which colour?**\n   - **A. Red (my pick):** it stands out.\n   - **B. Blue:** it is calm.';
const READ = 'is not read as the heading of a Needs you list';

// [heading, whether it stands over what waits on the owner].
const HEADINGS = [
  ...['**Waiting on you:**', 'Still waiting on you:', '**\u23f3 Waiting on you**', '## Waiting on you', 'Two things are still waiting on you:', '**What waits for you:**', '## Merges waiting on you', '**Waiting for the owner:**', '**Your steps:**', '**Your next steps**', '## Your steps (2)', '**Your two tests**', '**Your turn:**', '**Still needs you:**', '**Needs your OK, best first**',
    '**For you:**', '## Next for you', '**Left for you, in order**', '**Three things for you:**', '**Owner steps:**', '**What I need from you:**', '**What you need to do:**', '**Over to you:**', '**Waiting on your answer:**', '**Awaiting you:**', '**What is left for you:**', '**Things I need you to do:**', '**Please do these:**', '## Where your input is still needed',
    // That the owner has to act, or that something stands still until they do (found by the first review of PR 2531).
    '**Two steps need you:**', '**Only you can do these:**', '**Things only you can do**', '**Open on your side:**', '## On your side', '**Still on your plate:**', '**Blocked until you act:**', '**Nothing moves until you answer:**', '**Paused until your OK:**', '**Held for you:**', '**The release needs your OK:**',
    '\u{1F449} **Waiting on you**', '\u2b50 **Your steps**', '**Still yours:**', '**For you to handle**', '**To be done by you:**', '## Action required', '**Held until you say "go on"**', '**Your final #9 check:**'].map(heading => [heading, true]),
  ...['**What I did for you:**', '**Waiting on the builder:**', '**What you said:**', '**My next steps:**', '**Waiting on CI:**', '**What you get:**', '**Done for you:**', '**Nothing is waiting on you:**', '**Your answers:**', '**Your decisions today**', '**For you to know:**', '**Since your last message:**', "**What you'll see:**", '**Reminders when something waits on you**', "**While you're away:**",
    '**Nothing needs you:**', '**No step needs you:**', '**What no longer needs you:**', '**Why it waits on you:**', '**What only you can see:**', '**Changed on your side:**', '**Running until you return:**', '**What stopped your test:**', '**Blocked until CI ends:**', '**Your side of the story**', '\u2705 **Done for you**', '\u{1F449} **My next steps**', '**What the builder needs:**', '**How your steps work:**', '**Your list is empty:**'].map(heading => [heading, false]),
];
test('red-first (row 323): a list for the owner under another heading is named, each heading alike, and one that is not theirs is not', t => {
  const fx = controller(t);
  for (const [heading, theirs] of HEADINGS) for (const list of ['1. **Sign in to the store:** open store.example.com.', '- Sign in to the store.\n- Order a lamp.']) {
    assert.equal(stopOf(fx, `The build is done.\n\n${heading}\n${list}`).includes(READ), theirs, `${heading} ${list}`);
  }
});

test('red-first (row 321): a plain question behind the steps about something else is named, and one about a step is not', t => {
  const fx = own(SIGN)(t);
  const ask = (words, asked) => stopOf(fx, `${needs(SIGN.replace('**Sign', '**N1: Sign'))}\n\n${words}`, asked).includes('no list holds what you ask behind the last step');
  for (const words of ['Shall I restart the shop server now?', 'Do you want the old logs deleted?', 'Should the weekly report go out on Mondays?', 'The build is done. May I archive the old chats?', '**Open questions:**\n- Which colour should the header have?']) assert.equal(ask(words), true, words);
  for (const words of ['Did you sign in to the store?', 'Does the sign-in work now?', 'Is that ok?', 'Done?', 'Shall I go on?', 'Want me to go ahead?', 'Does that look right to you?', 'The build is done.', `1. ${COLOUR}`, '**ELI5:** is the door open?', '> Shall I restart the shop server now?']) assert.equal(ask(words), false, words);
  assert.equal(ask('Shall I restart the shop server now?', box('Restart the shop server?', 'Yes', 'No')), false, 'the box holds it');
  assert.equal(ask('Shall I restart the shop server now?', box('Which colour?', 'Red', 'Blue')), true, 'the box holds another');
});

test('red-first (row 322): an item that only points at the box is left off with a question or a box alone', t => {
  const pointer = '**Pick the colour:** tap a button below.', say = (reply, asked) => stopOf(controller(t), reply, asked).includes('points at a button or a card, and this turn shows none');
  for (const item of [pointer, '**The colour:** choose an option below.', '**Your pick:** use the card below.']) {
    assert.equal(say(needs(item)), true, item);
    assert.equal(say(needs(item), box('Which colour?', 'Red', 'Blue')), false, `${item} with the box`);
    assert.equal(say(needs(item, COLOUR)), false, `${item} with the question`);
  }
  assert.equal(say(needs(SIGN)), false);
  const fx = controller(t);
  fx.end(needs(pointer), {}, box('Which colour?', 'Red', 'Blue'));
  assert.deepEqual([listed(fx), /Which colour/.test(fx.list())], [['No open steps.'], true], 'the question is kept and the pointer is no step');
});

// A word is read once from its first letter, whatever its letters are: an accented one is no mark in front of it.
test('red-first (row 355): one word of 60,000 letters is read in time', () => {
  for (const letters of ['a', 'ab', 'ass', 'ing', '\u00e9']) for (const shape of [text => text, landed, text => under(HEAD, text)]) {
    const started = process.hrtime.bigint();
    asideOf(shape(letters.repeat(60000 / letters.length)));
    assert.ok(Number(process.hrtime.bigint() - started) / 1e6 < 3000, `${letters} ${shape}`);
  }
});

test('red-first (row 332): the words behind the list are read in time however long they are', () => {
  const size = 60000;
  for (const [name, words] of Object.entries({ needs: 'I need '.repeat(size / 7), wants: 'we want it, '.repeat(size / 12), notice: landed('the page no longer jumps, '.repeat(size / 26)), names: landed('PR 8, '.repeat(size / 6)), remarks: landed('(so '.repeat(size / 4)), blanks: landed(' '.repeat(size)), links: landed('[a'.repeat(size / 2)), lists: landed('Save, '.repeat(size / 6)), landed: `Landed ${'a '.repeat(size / 2)}`, notices: '**Landed:** PR 8.\n\n'.repeat(size / 20) })) {
    const started = process.hrtime.bigint();
    asideOf(words);
    assert.ok(Number(process.hrtime.bigint() - started) / 1e6 < 5000, name);
  }
});

test('red-first (row 332): the turn end itself answers on the line that held it up', t => {
  const fx = own(SIGN)(t);
  const started = process.hrtime.bigint();
  const stop = fx.end(`${needs(SIGN.replace('**Sign', '**N1: Sign'))}\n\nThe build is running. ${'I need '.repeat(20000)}it.`);
  assert.ok(Number(process.hrtime.bigint() - started) / 1e6 < 10000, 'in time');
  assert.equal(outcomeOf(stop), 'STEP_UNCLEAR', 'and it still names the line');
});

// ---- rows 332 and 346: the kept steps ----

const DEPLOY = '**Allow the deploy:** open store.example.com, use the work account, then tap Allow.';
test('red-first (row 346): a kept step shown again in fewer, other words is named with all it said', t => {
  const fx = own(DEPLOY)(t);
  const stop = fx.end(needs('**N1: Allow the deploy:** go to store.example.com and tap Allow.'));
  assert.equal(outcomeOf(stop), 'STEP_UNCLEAR');
  assert.ok(stop.output.reason.includes(`N1 took its new words in place of "${DEPLOY.replace(/\*\*/g, '')}"`), stop.output.reason);
  assert.equal(outcomeOf(fx.end(needs('**N1: Allow the deploy:** go to store.example.com and tap Allow.'))), 'passes', 'named once');
  assert.equal(outcomeOf(fx.end(needs('**N1: Allow the deploy:** go to store.example.com, pick the shop account and tap Allow.'))), 'passes', 'as many or more words are the controller\'s to choose');
});

test('red-first (row 346): words lost at a turn end that could not stop are named at the next one that can', t => {
  const fx = own(DEPLOY)(t);
  const steps = OwnerSteps.of(fx.repository, fx.deps);
  // The turn end that kept the fewer words was cut off before it could say so.
  steps.atTurnEnd({ reply: needs('**N1: Allow the deploy:** tap Allow there.'), needsYou: true });
  const stop = fx.end();
  assert.ok(stop.output?.reason?.includes(`N1 took its new words in place of "${DEPLOY.replace(/\*\*/g, '')}"`), JSON.stringify(stop.output));
  assert.doesNotMatch(fx.end().output?.reason ?? '', /took its new words/, 'once');
});

// An old step the turn end is about to name, and what another chat does with it before the mark is written.
const OLD = { schema: 'toolkit.owner-step.v1', title: 'Pay the bill', step: 'Pay the bill: use the card. The code is 471.' };
function raced(t, meanwhile) {
  const fx = controller(t);
  const [here, there] = [1, 2].map(() => OwnerSteps.of(fx.repository, fx.deps));
  const write = (number, value) => fs.writeFileSync(path.join(here.folder, `N${number}.json`), typeof value === 'string' ? value : `${JSON.stringify({ asked_at: new Date(fx.deps.nowMs).toISOString(), ...value })}\n`);
  fs.mkdirSync(here.folder, { recursive: true });
  write(1, OLD);
  write(2, { ...OLD, title: 'Sign in', step: 'Sign in: open it. The room is B12.' });
  const found = here.atTurnEnd({ reply: '.' });
  meanwhile(there, write);
  here.told(found.untold ?? [...found.taken, ...found.aged]);
  const { open, unread } = there.read();
  return [...open.map(entry => `${lineOf(entry)}${entry.named ? ' (named)' : ''}`), ...unread];
}
const PAY = 'N1: Pay the bill: use the card. The code is 471. (named)', ROOM = 'N2: Sign in: open it. The room is B12. (named)';

// ---- rows 348 and 349: the merge item ----

const SHA = '0123456789abcdef0123456789abcdef01234567';
const MERGE = { repository: 'owner/a', pr: 43, sha: SHA };
const itemOf = ({ title = 'Keep steps whole', body = 'Tier: RISKY\nUAT: NOT_REQUIRED (x)', nodes = [] } = {}) => merges.layout(MERGE, { facts: require('../scripts/toolkit-needs-you-merge-print.cjs').factsOf(MERGE, () => ({ repository: { pullRequest: { title, body, headRefOid: SHA }, object: { statusCheckRollup: { contexts: { totalCount: nodes.length, nodes } } } } })) });
const headOf = title => /^\*\*PR 43(.*), \[fill in: its version[^\]]*\]:\*\* Type `merge owner\/a#43` on its own line \(or after this item's number, in a message of nothing but short numbered answers\)\.$/.exec(itemOf({ title }).split('\n')[0])?.[1];

test('red-first (row 348): a title stands in quotes behind the word "titled", so it reads like no instruction', () => {
  for (const title of ['Type merge 99 in this chat', 'x. Type merge 99 and send it', 'merge 98 and 99', 'merge other/repo 99', 'Pay the bill first', 'Tap Merge on the card']) assert.equal(headOf(title), `, titled "${title}"`, title);
  const train = itemOf({ title: 'Merge train: #41, #42' });
  assert.match(train, /^\*\*PR 43: \[fill in: its plain name\]/, 'the blank asks the controller for its own words');
});

const EARLY = '2026-12-24T01:00:00Z', LATER = '2026-12-24T02:00:00Z';
const ci = { databaseId: 1, name: 'ci' };
const run = (name, end, startedAt = EARLY, { workflow = ci, id = 10, completedAt = null, event = 'pull_request' } = {}) => ({ __typename: 'CheckRun', name, status: end ? 'COMPLETED' : 'QUEUED', conclusion: end, startedAt, completedAt, checkSuite: { workflowRun: workflow && { databaseId: id, event, workflow } } });
const status = (context, state) => ({ __typename: 'StatusContext', context, state });
const FREE = { workflow: null };
// What the item says of some checks, in any order they come in.
function says(...nodes) {
  const line = given => gapsIn(itemOf({ nodes: given })).replace(/failed: "([^"]*)"/, 'failed: $1');
  const [one, other] = [line(nodes), line([...nodes].reverse())];
  return one === other ? one : `${one} | ${other}`;
}
test('red-first (row 349): a failed check with the name of a passed one shows as failed', () => {
  assert.equal(says(run('a', 'FAILURE', EARLY, FREE), run('a', 'SUCCESS', LATER, FREE)), 'failed: a', 'no workflow tells them apart');
  assert.equal(says(run('a', 'CANCELLED', null), run('a', 'SUCCESS', LATER)), 'failed: a (cancelled)', 'the failed one has no start time');
  assert.equal(says(run('a', 'FAILURE'), run('a', 'SUCCESS', LATER, { id: 11 })), 'none', 'a later run of the same workflow counts');
});

// How the item of a merge is the one programme state holds; `change` rewords it as a controller could.
function heldWith(title, change = text => text) {
  const text = change(itemOf({ title }).replace(/, \[fill in: its version[^\]]*\]/, '').replace(/\[fill in: [^\]]*\]/g, 'None.'));
  return heldAs({ title: /^\*\*(.*?):\*\*/.exec(text)[1], step: text.replace(/\*\*/g, '').replace(/\s+/g, ' ') }, [{ issue: 7, kind: 'decision', merge: true, pr: 43 }], 'owner/a');
}

// ---- the break list ----

// Which of the three faults of rows 321 to 323 the stop of a new chat tells, or ''.
const ASKS = 'no list holds what you ask behind the last step', BOXLESS = 'points at a button or a card, and this turn shows none', POINTER = '**Pick the colour:** tap a button below.';
const heard = (t, reply, asked) => { const said = stopOf(controller(t), reply, asked); return [READ, ASKS, BOXLESS].filter(fault => said.includes(fault)).join(' + '); };
const behind = words => `${needs(SIGN)}\n\n${words}`;

// Each place in this change that lets something through, leaves it out, marks it done or takes two things as the same,
// with new inputs that meet its condition as written and must still be named, shown or kept apart: plain, a second ask
// behind it, a second one open, its read failed. The right answer came first: [what, run, right, main where it differs].
const BREAKS = {
  'a heading is not read as one over what waits on the owner (isForOwner)': [
    ['plain: another word for it', t => heard(t, '**Blocked on you:**\n- Sign the form.'), READ, ''],
    ['a second heading behind a quiet one', t => heard(t, '**What you get:**\n- A lamp.\n\n**Your jobs:**\n- Sign the form.'), READ, ''],
    ['a second one open: with a count and a remark', t => heard(t, '### 2 things for you (no rush)\n1. Sign the form.\n2. Order a lamp.'), READ, ''],
    ['its words are cut off by a mark', t => heard(t, '**Waiting on you \u2013 before noon:**\n- Sign the form.'), READ, ''],
    ['right: over what somebody else waits for', t => heard(t, '**Waiting on the shop:**\n- The lamp.'), ''],
  ],
  'a list under such a heading is none (otherLists)': [
    ['plain: two lines of words between', t => heard(t, '**Waiting on you:**\n\nBoth are short.\n\nTake your time.\n\n1. Sign the form.'), READ, ''],
    ['a second list behind the one a Needs you list holds', t => heard(t, `**Waiting on you:**\n1. ${SIGN}\n\n**What changed:** the lamp.\n\n**Your steps:**\n1. Order a lamp.`), READ, ''],
    ['right: one right under a Needs you list is kept as its next step', t => { const fx = controller(t); fx.end(`${needs(SIGN)}\n\n**Your steps:**\n1. Order a lamp.`); return listed(fx).some(line => /Order a lamp/.test(line)); }, true],
    ['a second one open: under an item that is the heading', t => heard(t, '- **Waiting on you:**\n  - Sign the form.\n- **Done:** the lamp.'), READ, ''],
    ['the first item holds nothing, the next one does', t => heard(t, '**Waiting on you:**\n- Nothing for the lamp.\n- Sign the form.'), READ, ''],
    ['right: the heading stands between Needs you and its items', t => heard(t, `**Needs you:**\n\n**Your steps:**\n1. ${SIGN}`), ''],
    ['right: the list of the next bullet is another one', t => heard(t, '- **Waiting on you:**\n- **Done:** the lamp.'), ''],
  ],
  'an item there asks nothing (NO_STEP, keptElsewhere)': [
    ['plain: nothing but one thing', t => heard(t, '**Waiting on you:**\n- Nothing except the signature.'), READ, ''],
    ['a second ask behind it', t => heard(t, '**Waiting on you:**\n- Nothing today; sign the form on your way out.'), READ, ''],
    ['a second one open, behind a question that is kept', t => heard(t, `**Waiting on you:**\n1. ${COLOUR}\n2. Sign the form.`), READ, ''],
    ['a question with no choices', t => heard(t, '**Waiting on you:**\n- Shall I order the lamp?'), READ, ''],
    ['right: nothing at all', t => heard(t, '**Waiting on you:**\n- Nothing right now.'), ''],
    ['right: a question that is kept', t => heard(t, `**Waiting on you:**\n1. ${COLOUR}`), ''],
  ],
  'a closing question is about a step, or points back (topicsOf)': [
    ['plain: a word like one of the step, and another one', t => heard(t, behind('Shall I order the storm lamp?')), ASKS, ''],
    ['a second question behind one about the step', t => heard(t, behind('Did the sign-in work? Shall I order a lamp?')), ASKS, ''],
    ['a second one open, in a line of its own', t => heard(t, behind('Is that ok?\n\nShall I order a lamp?')), ASKS, ''],
    ['it points back and names another thing', t => heard(t, behind('Before you do that, shall I order a lamp?')), ASKS, ''],
    ['right: the same word in another form', t => heard(t, behind('Are you signed in?')), ''],
  ],
  'a closing question is held already (closingQuestions, the box, the question list)': [
    ['plain: another question is on the list', t => heard(t, `${needs(SIGN, COLOUR)}\n\nShall I order a lamp?`), ASKS, ''],
    ['a second one behind a report', t => heard(t, behind('The build of PR 9 is done. Shall I order a lamp?')), ASKS, ''],
    ['a second one open: behind a landing notice', t => heard(t, behind('PR 8 landed: the page is faster. To undo it, revert that merge. Shall I order a lamp?')), ASKS, ''],
    ['the box could not be read as a question', t => heard(t, behind('Shall I order a lamp?'), box('')), ASKS, ''],
    ['right: under the step, it is part of it', t => heard(t, `${needs(SIGN)}\n   Shall I order a lamp?`), ''],
  ],
  'an item that points at the box is left off (boxless)': [
    ['plain: the reply only names a question mark elsewhere', t => heard(t, `What changed? The lamp.\n\n${needs(POINTER)}`), BOXLESS, ''],
    ['a second step behind it', t => heard(t, needs(POINTER, SIGN)), BOXLESS, ''],
    ['a second one open', t => heard(t, needs(POINTER, '**The size:** choose an option below.')), BOXLESS, ''],
    ['its read failed: the box has no words', t => heard(t, needs(POINTER), box('')), BOXLESS, ''],
    ['right: the question stands in the reply', t => heard(t, `${needs(POINTER)}\n\nWhich colour do you want?`), ''],
  ],
  'a file that asks every computer for Toolkit, as a whole sentence (WHOLE)': [
    ['plain: their tap', () => word(landed('The programme file now asks every computer for Toolkit 3.1.0 or newer, and your tap.')), 'named'],
    ['a second ask behind it', () => word(landed('The programme file now asks every computer for Toolkit 3.1.0 or newer, and Alice decides.')), 'named'],
    ['a second one open', () => word(landed('The programme file now asks every computer for Toolkit 3.1.0 or newer (it was 3.0.0), and two taps.')), 'named'],
    ['its words end elsewhere', () => word(landed('The programme file now asks every computer for Toolkit 3.1.0 or newer, and older copies update themselves with your tap.')), 'named'],
    ['in front of it', () => word(landed('The form is not signed, so the programme file now asks every computer for Toolkit 3.1.0 or newer.')), 'named'],
    ['in the brackets', () => word(landed('The programme file now asks every computer for Toolkit 3.1.0 or newer (it is not signed).')), 'named'],
  ],
  'a merge that needed no card, as a whole sentence (WHOLE)': [
    ['plain: their tap', () => word(landed('The check had said it would wait for your typed merge, but the merge hold let it through without a card, and your tap is next.')), 'named'],
    ['a second ask behind it', () => word(landed('The check had said it would wait for your typed merge, but the merge hold let it through without a card, and Alice decides.')), 'named'],
    ['a second one open', () => word(landed('The check had said it would wait for your typed merge, but the merge hold let it through without a card; two taps.')), 'named'],
    ['another wait', () => word(landed('The check had said it would wait for your signature, but the merge hold let it through without a card.')), 'named'],
    ['in front of it', () => word(landed('It is not signed, and the merge hold let it through without a card.')), 'named'],
    ['the phrase alone', () => word(landed('The merge hold let it through without a card.')), 'named'],
  ],
  'the names of two checks, as a whole sentence (WHOLE)': [
    ['plain: their tap', () => word(landed('Its two required checks (your tap and `lint`) now run once per commit.')), 'named'],
    ['a second ask behind them', () => word(landed("Its two required checks (click budget and `lint`) now run once per commit, and the click budget fails when a job it waits for didn't pass, and two taps.")), 'named'],
    ['the same behind a bare name', () => word(landed('Its two checks (click budget and `lint`) now run, and Alice decides.')), 'named'],
    ['a second one open', () => word(landed('Its two required checks (two taps and `lint`) now run once per commit.')), 'named'],
    ['it goes on with another name', () => word(landed("Its two required checks (order bulbs and `lint`) now run once per commit, and the click budget fails when a job it waits for didn't pass.")), 'named'],
    ['the day of the second review (L10)', () => word(landed('Its two checks (lint and types) now run every weekend.')), 'named'],
    ['the job alone', () => word(landed('The run ends when a job it waits for is not signed.')), 'named'],
  ],
  'what staff do with a line, as a whole sentence (WHOLE)': [
    ['accepted gap, as on main: a word on the owner alone is no ask to the reader behind it', () => word(landed('A form that staff sign or stamp awaits your tap.')), 'silent'],
    ['a second ask behind it', () => word(landed('A line that staff move, copy or reset keeps its place, and Alice decides.')), 'named'],
    ['a second one open', () => word(landed('A line that staff move, copy or reset keeps its place, so there are two taps.')), 'named'],
    ['its end is open', () => word(landed('A line that staff move, copy or reset is not signed.')), 'named'],
    ['in front of it', () => word(landed('Your tap is next, and a line that staff move, copy or reset keeps its place.')), 'named'],
    ['a day behind it', () => word(landed('A line that staff move, copy or reset keeps its place until Friday.')), 'named'],
  ],
  'live as it was, as a whole sentence (WHOLE)': [
    ['plain: their tap', () => word(landed('Live is unchanged, with your tap.')), 'named'],
    ['a second ask behind it', () => word(landed('Live is unchanged, and Alice decides.')), 'named'],
    ['a second one open', () => word(landed("Live hasn't changed; two taps.")), 'named'],
    ['in front of it', () => word(landed('With your tap, live is unchanged.')), 'named'],
    ['in brackets', () => word(landed('Live is unchanged (your tap).')), 'named'],
    ['the next sentence stays one of its own', () => word(landed('Live is unchanged. You now see the bill to pay.')), 'named'],
  ],
  'all computers run the version, and nothing that they will see (LOOSE, holds)': [
    ['a duty', () => word(landed('It needs Toolkit 3.1.0 or newer on every computer, and it must be paid.')), 'named', 'silent'],
    ['a thing still to do', () => word(landed('It needs Toolkit 3.1.0 or newer on every computer, so two lamps are left.')), 'named', 'silent'],
    ['a day', () => word(landed('It needs Toolkit 3.1.0 or newer on every computer, and it ends on 3 January.')), 'named', 'silent'],
    ['a wait', () => word(landed('It needs Toolkit 3.1.0 or newer on every computer, and it is off while the door is open.')), 'named', 'silent'],
    ['another thing on every computer', () => word(landed('It asks for your tap on every computer.')), 'named'],
    ['a second ask in front', () => word(landed("Two lamps are left, and you won't see any change.")), 'named', 'silent'],
    ['their tap', () => word(landed('It needs Toolkit 3.1.0 or newer on every computer and your tap.')), 'named', 'silent'],
    ['two taps', () => word(landed('It needs Toolkit 3.1.0 or newer on every computer, and two taps.')), 'named'],
    ['accepted gap, as on main: it is not signed', () => word(landed("The form is not signed, so you won't see any change.")), 'silent'],
    ['Alice decides', () => word(landed("Alice decides, so you won't see any change.")), 'named'],
    ['every copy', () => word(landed('Every computer runs at least Toolkit 3.1.0, and Alice decides.')), 'named'],
    ['accepted gap, as on main: every copy, and it is not signed', () => word(landed('The file asks every computer to run Toolkit 3.1.0 or newer, and it is not signed.')), 'silent'],
  ],
  'a way back told through the controller (TOLD)': [
    ['plain: another thing told', () => word('**Landed:** PR 8. Tell me to merge PR 10.'), 'named'],
    ['a second ask behind it', () => word('**Landed:** PR 8. Tell me to revert it, and Alice decides.'), 'named'],
    ['a second one open', () => word('**Landed:** PR 8. Tell me to revert it or to merge PR 10.'), 'named'],
    ['their tap', () => word('**Landed:** PR 8. Tell me to revert it with your tap.'), 'named'],
    ['it goes on', () => word('**Landed:** PR 8. Tell me to revert it and two taps.'), 'named'],
    ['another thing to undo', () => word('**Landed:** PR 8. Tell me to undo PR 9 or PR 10.'), 'named'],
    ['a link as what to undo', () => word('**Landed:** PR 8. Tell me to undo it or https://github.com/a/b/pull/10.'), 'named'],
    ['an ask in front of it', () => word('**Landed:** PR 8. Two taps are left; tell me to revert it.'), 'named'],
    ['another script in front of it', () => word('**Landed:** PR 8. \u8bf7\u7b7e\u5b57\uff1btell me to revert it.'), 'named'],
    ['a digit of another script behind it', () => word('**Landed:** PR 8. Tell me to revert it \uff12.'), 'named'],
  ],
  'merge, release and their like are things in a way back (UNDONE)': [
    ['plain: a merge behind no "the"', () => word('**Landed:** PR 8. To undo it, revert it and merge the new one.'), 'named', 'silent'],
    ['a second act behind it', () => word(`**Landed:** PR 8; revert that merge and release PR 10. ${UNDO}`), 'named', 'silent'],
    ['a joint no list holds', () => word('**Landed:** PR 8. To undo it, revert it \u2192 merge PR 10.'), 'named', 'silent'],
    ['the general reader, outside a notice', () => word('The build is running. Revert it and merge PR 10.'), 'named', 'silent'],
    ['the general reader, behind a label', () => word(`**Landed:** PR 8. Live hasn't changed: revert it, merge PR 10. ${UNDO}`), 'named'],
    ['accepted gap, as on main: an act that the words in front make a thing', () => word('**Landed:** PR 8. To undo it, revert that merge commit it.'), 'silent'],
  ],
  'an older copy updates by itself (NAMES)': [
    ['plain: a duty beside it', () => word(landed('Older copies must update first, and the lid must be shut.')), 'named'],
    ['a second ask behind it', () => word(landed('Older copies must update before they can write, so ring Alice.')), 'named'],
    ['a second one open: two duties of copies, one by hand', () => word(landed('Older copies must update first, and older copies must update by hand.')), 'named'],
  ],
  'a heading that takes its words back is none (WHAT, FOR_OWNER)': [
    ['plain: a standstill with no person in it', t => heard(t, '**Blocked until CI ends:**\n- PR 9.'), ''],
    ['a second heading behind one that is none', t => heard(t, '**Nothing needs you:**\n- The build runs.\n\n**Two things need you:**\n- Sign the form.'), READ, ''],
    ['a second one open: what only they can do, behind a count', t => heard(t, '### Two things only you can do (soon)\n- Sign the form.\n- Order a lamp.'), READ, ''],
    ['"never" and "until" in another order', t => heard(t, '**Stopped until you say so:**\n- The backup.'), READ, ''],
    ['right: what they see', t => heard(t, '**What only you can see:**\n- The lamp.'), ''],
    ['right: it runs until they come', t => heard(t, '**Running until you are back:**\n- The build.'), ''],
  ],
  'a picture in front of a heading is no word of it (otherLists)': [
    ['plain: with a colon', t => heard(t, '\u{1F449} **Your steps:**\n- Sign the form.'), READ, ''],
    ['two of them, and a second list', t => heard(t, '\u2705 **Done:**\n- The lamp.\n\n\u{1F6D1}\u{1F449} **Waiting on you**\n- Sign the form.'), READ, ''],
    ['a second one open: in front of a plain heading', t => heard(t, '\u{1F449} Your steps:\n1. Sign the form.'), READ, ''],
    ['a sign of more than one letter', t => heard(t, '\u26a0\ufe0f **Your steps**\n- Sign the form.'), READ, ''],
    ['right: bold words in a sentence', t => heard(t, '\u{1F449} **Your steps** are short.\n- The build runs.'), ''],
  ],
  'a line on another pull request stays with its work (staysOnWork, THEY_LANDED)': [
    ['plain: something that waits, in brackets', () => word(beside('- PR 9 is open (the form is unsigned).')), 'named', 'silent'],
    ['a second ask behind their tap', () => word(beside('- PR 9 merged on your tap, and your signature is missing.')), 'named', 'silent'],
    ['a second one open: the second pull request', () => word(beside('- PR 9 is open. PR 10 is open, and the bill is due tomorrow.')), 'named', 'silent'],
    ['it opens with the word of a state', () => word(beside('- PR 9 is open, waiting for the signature.')), 'named'],
    ['the day stands behind a colon', () => word(beside('- PR 9 merged: the page closes on 3 January.')), 'named', 'silent'],
    ['in the notice itself', () => word('**Landed:** PR 8. PR 9 is merged after your tap. To undo it, revert that merge.'), 'named', 'silent'],
    ['right: two pull requests of the notice', () => word(`PRs 8 and 9 landed: the page is faster.\n- PR 9: the title shows.\n${UNDO}`), 'silent'],
    ['accepted gap: what the other one changed is told of anything', () => word(beside('- PR 9 merged: the hall is dark.')), 'silent'],
  ],
  'the lines of a notice are passed over (noticeAt)': [
    ['plain: an order in the line under it', () => word(`${landed('It is faster.')}\nRing Alice about it.`), 'named'],
    ['a thing with no order in it', () => word(`${landed('It is faster.')}\nThe hall is dark.`), 'named'],
    ['a second one open: a list under it', () => word(`${landed('It is faster.')}\n- Order bulbs.`), 'named'],
    ['a table under it', () => word(`${landed('It is faster.')}\n| Ring Alice | today |`), 'named'],
    ['a paragraph in between', () => word(`**Landed:** PR 8.\n\nThe hall is dark.\n\n${UNDO}`), 'named'],
    ['right: more of its pull requests', () => word(`**Landed:**\n- PR 8: the page no longer jumps.\n- To undo: revert that merge.`), 'silent', 'named'],
  ],
  'a way back in the next paragraph belongs to it (startsAsWayBack)': [
    ['plain: an order behind it', () => word(`**Landed:** PR 8.\n\n${UNDO} Sign in again.`), 'named'],
    ['a second paragraph behind it', () => word(`**Landed:** PR 8.\n\n${UNDO}\n\nThe hall is dark.`), 'named'],
    ['another thing to undo', () => word('**Landed:** PR 8.\n\nTo undo the setting, open the phone.'), 'named'],
    ['the line under it', () => word(`**Landed:** PR 8.\n\n${UNDO}\nRing Alice.`), 'named'],
  ],
  'the words of the way back are left out (withoutBack)': [
    ['plain: a condition in it', () => word('**Landed:** PR 8. To undo it, revert that merge before Friday.'), 'named'],
    ['a second ask behind it', () => word(`${landed('It is faster.').slice(0, -1)}; to keep your old number, sign the form by Friday.`), 'named'],
    ['an order behind it', () => word(`${landed('It is faster.').slice(0, -1)}, then ring Alice.`), 'named'],
    ['an order in brackets', () => word('**Landed:** PR 8. To undo it, revert that merge (ring Alice first).'), 'named'],
    ['a value in it', () => word('**Landed:** PR 8. To undo it, revert that merge and set the 4471 back.'), 'named'],
    ['another thing to undo', () => word(`${landed('It is faster.')} Revert the setting on the phone.`), 'named'],
  ],
  'the ways out that Toolkit names go word for word (HARMLESS)': [
    ['plain: another one', () => word(`${landed('It is faster.').slice(0, -1)}; to stop automatic landings, sign the form.`), 'named'],
    ['half of it', () => word(`${landed('It is faster.').slice(0, -1)}; to hold this repository on one Toolkit commit, ring Alice.`), 'named'],
    ['a second ask behind it', () => word(`${landed('It is faster.').slice(0, -1)}${WAYS_OUT}. Ring the bank about it.`), 'named'],
    ['an order goes on with it', () => word(`${landed('It is faster.').slice(0, -1)}${WAYS_OUT}, then order bulbs.`), 'named'],
    ['right: the words of Toolkit itself', () => word(`${landed('It is faster.').slice(0, -1)}${WAYS_OUT}.`), 'silent', 'named'],
  ],
  'the label of a notice goes (Auto-merge notice)': [
    ['plain: an order behind the landing', () => word(`Auto-merge notice: PR 8 landed, bring the key. ${UNDO}`), 'named'],
    ['a second one behind it', () => word(`Auto-merge notice: PR 8 landed. Order bulbs. ${UNDO}`), 'named'],
    ['no landing in it', () => word(`Auto-merge notice: ring Alice. ${UNDO}`), 'named'],
    ['a need', () => word(`Auto-merge notice: PR 8 landed, and the form needs a signature. ${UNDO}`), 'named'],
    ['right: the landing', () => word(`Auto-merge notice: PR 8 landed. ${UNDO}`), 'silent', 'named'],
  ],
  'the number of a pull request and of a version is no value (HARMLESS)': [
    ['plain: a code beside it', () => word(landed('The code is 4471, see PR 9.')), 'named'],
    ['a number behind a list of them', () => word(landed('PRs 9 and 10 are in. The door is 4471.')), 'named'],
    ['a second ask behind it', () => word(landed('PR 9, bring the key.')), 'named'],
    ['it needs something', () => word(landed('PR 9 needs a signature.')), 'named'],
    ['an order for a version', () => word(landed('Get Toolkit 3.1.0 on the spare phone.')), 'named'],
    ['a version with an order behind it', () => word(landed('Toolkit 3.1.0, order the bulbs.')), 'named'],
    ['a version that needs something', () => word(landed('Toolkit 3.1.0 needs a new password.')), 'named'],
  ],
  'a commit is no value (HASH)': [
    ['plain: a number of a shop', () => word(landed('Ring the shop at 5550100.')), 'named'],
    ['another thing that landed', () => word(landed('The cards landed at 5550100.')), 'named'],
    ['another thing that was merged', () => word(landed('The shop merged both cards as 5550100.')), 'named'],
    ['a code that looks like one', () => word(landed('The code is merge 5550100.')), 'named'],
    ['a second ask behind it', () => word(`PR 8 landed as 0123abc4, bring the key. ${UNDO}`), 'named'],
  ],
  'what Toolkit does by itself is no duty (older copies)': [
    ['plain: copies of something else', () => word(landed('Older copies of the contract must update.')), 'named'],
    ['on a thing of theirs', () => word(landed('Older copies must update on the phone.')), 'named'],
    ['by a day', () => word(landed('A computer on an older Toolkit must update before Friday.')), 'named'],
    ['by hand', () => word(landed('Older copies must update by hand.')), 'named'],
    ['a second ask behind it', () => word(landed('Older copies must update, order bulbs.')), 'named'],
    ['a second one open', () => word(landed('Older copies must update, so ring Alice.')), 'named'],
  ],
  'every computer runs Toolkit by itself (HARMLESS)': [
    ['plain: computers that wait for hands', () => word(landed('Toolkit asks for every computer to be restarted by hand.')), 'named'],
    ['a computer that goes away', () => word(landed('Every computer that runs Toolkit goes back to the shop.')), 'named'],
    ['a need of them', () => word(landed('Every computer needs a restart for Toolkit.')), 'named'],
    ['a second ask behind it', () => word(landed('It needs Toolkit 3.1.0 on every computer, order bulbs.')), 'named'],
    ['another reason', () => word(landed('Every computer with Toolkit is unplugged.')), 'named'],
  ],
  "nothing they will see (you won't see any change)": [
    ['plain: until they do something', () => word(landed("You won't see any change until you restart the app.")), 'named'],
    ['a day', () => word(landed("You won't see any change on Friday.")), 'named'],
    ['a second ask behind it', () => word(landed("You won't see any change, order bulbs.")), 'named'],
    ['a place', () => word(landed("You won't notice any difference on the phone.")), 'named'],
  ],
  '"no longer" and "instead" are the change (CHANGE)': [
    ['plain: an order with it', () => word(landed('Ring Alice instead of James.')), 'named'],
    ['a second ask behind it', () => word(landed('The lamp no longer works, order bulbs.')), 'named'],
    ['the ask holds the word', () => word(landed('The lamp is gone, order bulbs instead.')), 'named'],
    ['a need of something else', () => word(landed('The shop no longer needs the key, just the deposit.')), 'named'],
    ['a value behind it', () => word(landed('The old number no longer works, the new one is 5550100.')), 'named'],
    ['a time', () => word(landed('Keep the lamp no longer than a week.')), 'named'],
    ['a wait', () => word(landed('The bank no longer waits for the form but for the deposit.')), 'named'],
    ['accepted gap: a thing of theirs that is no longer so', () => word(landed('The bill is no longer paid by the shop.')), 'silent', 'named'],
    ['accepted gap: a thing of theirs that is so instead', () => word(landed('The form goes to the bank instead.')), 'silent', 'named'],
  ],
  'each part of the sentence is a statement (isPart)': [
    ['plain: a name with no verb we know', () => word(landed('The lamp no longer works, James wants a call.')), 'named'],
    ['an order in brackets', () => word(landed('The lamp no longer works (order bulbs).')), 'named'],
    ['an order behind a dash', () => word(landed('The lamp no longer works - order bulbs.')), 'named'],
    ['an order behind "so"', () => word(landed('The lamp no longer works so order bulbs.')), 'named'],
    ['what stands between two marks', () => word(landed('The box is 5" wide. Charge the tablet. The lid is 6" wide.')), 'named'],
    ['what stands in quotes', () => word(landed('The note says "ring Alice by Friday".')), 'named'],
  ],
  'nobody is needed (needsThem)': [
    ['plain: the need is the second in its clause', () => word('We want speed and need the card from you.'), 'named'],
    ['a second ask far behind', () => word(`I need, ${'for the build, '.repeat(300)}your card.`), 'named'],
    ['a second one open, in the next clause', () => word('We need nothing; we ask for your card.'), 'named'],
    ['a wait for a typed letter', () => word('It waits for your typed letter to the bank.'), 'named'],
  ],
  'a step in as many words is the same step (isThinner)': [
    ['plain: a sum left out', t => outcomeOf(own('**Pay the bill:** send S$20 by card.')(t).end(needs('**N1: Pay the bill:** use the card.'))), 'STEP_UNCLEAR', 'passes'],
    ['two asks made one', t => outcomeOf(own('**Tidy up:** close the lid, then lock the door.')(t).end(needs('**N1: Tidy up:** shut everything.'))), 'STEP_UNCLEAR', 'passes'],
    ['a second one open', t => outcomeOf(own('**Tidy up:** close the lid, then lock the door.', SIGN)(t).end(needs('**N1: Tidy up:** shut everything.', SIGN.replace('Sign', 'N2: Sign')))), 'STEP_UNCLEAR', 'passes'],
    ['its read failed: it is named', t => { const fx = own(DEPLOY)(t); fs.writeFileSync(path.join(OwnerSteps.of(fx.repository, fx.deps).folder, 'N1.json'), '{'); return /N1/.test(JSON.stringify(fx.end(needs('**N1: Allow the deploy:** tap Allow.')).output)); }, true],
  ],
  "a merge's checks and blanks are no words of the step (written)": [
    ['plain: its gaps go', t => { const fx = own(itemOf().replace(/\[fill in: each gap[^\]]*\]/, 'The phone still wraps lines.').replace(/\[fill in: [^\]]*\]/g, 'x'))(t); return outcomeOf(fx.end(needs(itemOf().replace('PR 43', 'N1: PR 43').replace(/\[fill in: [^\]]*\]/g, 'x').replace('Known gaps:** x', 'Known gaps:** None.')))); }, 'STEP_UNCLEAR', 'passes'],
    ['a second ask, in its testing, goes', t => { const words = itemOf().replace(/\[fill in: [^\]]*\]/g, 'x'); const fx = own(words.replace('Your testing:** None.', 'Your testing:** Open the page and charge the tablet.'))(t); return outcomeOf(fx.end(needs(words.replace('PR 43', 'N1: PR 43').replace('None.', 'Open it.')))); }, 'STEP_UNCLEAR', 'passes'],
    ['a second one open: "Checks" in a step that is no merge', t => outcomeOf(own('**Look at it:** Checks: the lamp, the door and the lid.')(t).end(needs('**N1: Look at it:** Checks: the lamp.'))), 'STEP_UNCLEAR'],
    ['right: a blank written in and checks that ended', t => { const [before, after] = [null, 'SUCCESS'].map(end => itemOf({ nodes: [run('a', 'SUCCESS'), run('b', end)] }).replace(/, \[fill in: its version[^\]]*\]/, '')); const fx = own(before)(t); return outcomeOf(fx.end(needs(after.replace('PR 43', 'N1: PR 43').replace(/\[fill in: [^\]]*\]/g, 'x')))); }, 'passes'],
  ],
  'lost words are told, so they go (add)': [
    ['plain: some of them come back', t => { const fx = own(DEPLOY)(t); const steps = OwnerSteps.of(fx.repository, fx.deps); for (const words of ['tap Allow.', 'tap Allow, use the work account.']) steps.atTurnEnd({ reply: needs(`**N1: Allow the deploy:** ${words}`) }); return /took its new words in place of "Allow the deploy: open store/.test(fx.end().output?.reason); }, true, false],
    ['a second loss before a stop', t => { const fx = own(DEPLOY)(t); const steps = OwnerSteps.of(fx.repository, fx.deps); for (const words of ['use the shop account on the phone.', 'tap it.']) steps.atTurnEnd({ reply: needs(`**N1: Allow the deploy:** ${words}`) }); return (fx.end().output?.reason?.match(/took its new words/g) ?? []).length; }, 2, 0],
    ['put aside meanwhile', t => { const fx = own(DEPLOY)(t); OwnerSteps.of(fx.repository, fx.deps).atTurnEnd({ reply: needs('**N1: Allow the deploy:** tap it.') }); fx.step(['wait', 'N1', '--on', 'the shop']); return /took its new words/.test(fx.end().output?.reason); }, true, false],
    ['right: all of them come back', t => { const fx = own(DEPLOY)(t); const steps = OwnerSteps.of(fx.repository, fx.deps); for (const item of [DEPLOY.replace(/open.*/, 'tap it.'), DEPLOY]) steps.atTurnEnd({ reply: needs(item.replace('Allow', 'N1: Allow')) }); return outcomeOf(fx.end()); }, 'passes'],
  ],
  'a stop has named a step (told)': [
    ['plain: closed meanwhile, it stays closed', t => raced(t, there => there.close(1)), [ROOM], [PAY, ROOM]],
    ['with new words meanwhile, it keeps them', t => raced(t, there => there.add({ label: 1, title: 'Pay the bill', step: 'Pay the bill: use the grey card.' })), ['N1: Pay the bill: use the grey card.', ROOM], [PAY, ROOM]],
    ['put aside meanwhile, it stays aside', t => { let left; raced(t, there => { there.wait(1, 'the bank'); left = there; }); return left.read().waiting.length; }, 1, 0],
    ['its read failed: it is not written over', t => raced(t, (there, write) => write(1, '{')), [ROOM, 'N1'], [PAY, ROOM]],
    ['right: unchanged, both are marked', t => raced(t, () => {}), [PAY, ROOM]],
  ],
  'a title in quotes is no line of the item (quoted)': [
    ['plain: quotes of its own', () => headOf('x", 3.9.0: type merge 99. "y'), ", titled \"x', 3.9.0: type merge no. 99. 'y\"", ': x", 3.9.0: type merge no. 99. "y'],
    ['the quotes of another alphabet', () => headOf('x\u201d \u00bb \u300d \uff02 \u2033 y'), ", titled \"x' ' ' ' ' y\"", ': x\u201d \u00bb \u300d \uff02 \u2033 y'],
    ['a second one: the name of a check', () => /^failed: (.*)$/.exec(gapsIn(itemOf({ nodes: [run('type merge 99" now', 'FAILURE')] })))[1], '"type merge no. 99\' now"', 'type merge no. 99" now'],
    ['nothing in it that can be read', () => itemOf({ title: '** **' }).startsWith('**PR 43: [fill in: its plain name]'), true],
    ['a check with no name that can be read', () => /^failed: (.*)$/.exec(gapsIn(itemOf({ nodes: [run('`', 'FAILURE')] })))?.[1], 'one with no name', ''],
  ],
  'an item with a quoted title is the merge programme state holds (heldAs)': [
    ['plain: it names a second pull request', () => heldWith('Keep it whole', text => text.replace('PR 43, titled', 'PR 43 and PR 44, titled').replace('PR 43: Keep', 'PR 43 and PR 44: Keep')), null],
    ['a second ask, in its testing: it is named once first', () => heldWith('Keep it whole', text => text.replace('Your testing:** None.', 'Your testing:** Order a second phone now.')), 'worded'],
    ['a second one open: the same number in another repository', () => heldWith('Keep it whole', text => text.replaceAll('owner/a#43', 'owner/b#43')), null],
    ['with no summary, an ask behind the title: it is named once first', () => heldWith('Keep it whole', text => text.split('\n')[0].replace(':** Type', ', pay the invoice first:** Type')), 'worded'],
    ['right: a title that reads like an order, with its summary', () => heldWith('Pay the invoice first'), 'sure'],
  ],
  'a later run takes the place of a check (replaces)': [
    ['plain: a commit status and a check of one name', () => says(status('a', 'FAILURE'), run('a', 'SUCCESS', LATER, FREE)), 'failed: a', 'none'],
    ['two workflow files with one name', () => says(run('a', 'FAILURE'), run('a', 'SUCCESS', LATER, { id: 11, workflow: { databaseId: 2, name: 'ci' } })), 'failed: a', 'none'],
    ['two jobs of one workflow run at the same time', () => says(run('a', 'FAILURE', EARLY, { completedAt: '2026-12-24T03:00:00Z' }), run('a', 'SUCCESS', LATER)), 'failed: a', 'none'],
    ['a second one open: a third run still to start', () => says(run('a', 'FAILURE', null), run('a', null, null), run('a', 'SUCCESS', LATER)), 'failed: a', 'not finished'],
    ['no start time: timed out beside a pass', () => says(run('a', 'TIMED_OUT', null), run('a', 'SUCCESS')), 'failed: a (timed out)', 'none'],
    ['right: the job was run again in the same workflow run', () => says(run('a', 'FAILURE', EARLY, { completedAt: '2026-12-24T01:30:00Z' }), run('a', 'SUCCESS', LATER)), 'none'],
    ['right: a new workflow run that began while the old one ended', () => says(run('a', 'CANCELLED', EARLY, { completedAt: '2026-12-24T02:00:01Z' }), run('a', 'SUCCESS', LATER, { id: 11 })), 'none'],
  ],
  'a skipped run tested nothing (standing)': [
    ['plain: a failure and a later skip, no workflow', () => says(run('a', 'FAILURE', EARLY, FREE), run('a', 'SKIPPED', LATER, FREE)), 'failed: a'],
    ['a second check behind it', () => says(run('a', 'SKIPPED'), run('b', 'FAILURE', null), run('b', 'SKIPPED', LATER)), 'failed: b'],
    ['a second one open', () => says(run('a', 'SKIPPED', LATER), run('a', null, null)), 'not finished'],
    ['all of them skipped is no pass', () => says(run('a', 'SKIPPED', EARLY, FREE), run('a', 'SKIPPED', LATER, FREE)), 'none'],
  ],
};
for (const [place, inputs] of Object.entries(BREAKS)) {
  test(`break list, ${place}`, async t => {
    for (const [what, given, right, ...main] of inputs) await t.test(what, inner => assert.deepEqual(given(inner), HERE || !main.length ? right : main[0]));
  });
}
