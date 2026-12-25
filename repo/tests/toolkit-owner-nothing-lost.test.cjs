'use strict';

// What the owner must do or know is never lost or shortened in silence, and a right reply is never sent back (#1808 rows
// 331, 332 and 346 to 349, December 2026). Through the real turn-end check of a controller's chat, with replies made up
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
const merges = require(path.join(ROOT, 'repo/scripts/toolkit-needs-you-merge.cjs'));
const { heldAs } = require(path.join(ROOT, 'repo/scripts/toolkit-owner-held-steps.cjs'));
const { controller } = require(path.join(ROOT, 'repo/tests/support/owner-lists-fixture.cjs'));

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
const landed = middle => `**Landed:** PR 8, the lamp rule. ${middle} ${UNDO}`;

test('red-first (rows 331, 347): a landing notice with its effect and its undo sends no turn back', t => {
  const fx = own(SIGN)(t);
  for (const notice of [
    landed('The page no longer jumps.'), landed('The list now shows the title instead of the number.'),
    '**Landed:** PR 8. On a phone, Save works again. To undo it, revert the merge.',
    'PR 8 landed under task auto-merge as 0123abc. Older copies must update first. Undo by reverting 0123abc.',
    '**Landed:**\n- PR 8: the page no longer jumps.\n- PR 9: a line keeps its price instead of losing it.\n- To undo: revert either merge.',
    '**Landed:** PR 8. You now see your own quotes first.\n\nTo undo it, revert that merge.',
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

// What a landing changed, told in every form a real notice took: silent. What holds something for the owner: named.
const CHANGED = [
  'The page no longer jumps.', 'The old key no longer opens the door.', 'On a phone, Save works again.', 'Old copies of the lamp app must update once.', 'Lamps never flicker at start.',
  'Save, Print and Share work on a phone.', 'You now see your own quotes first.', 'You no longer need to sign in twice.', 'You can now sort the list by price.', "You won't see any change.",
  'The app now asks before you delete a quote.', 'If the login fails, the page now says why.', 'The nightly sweep job now runs at 3 am.', 'The limit went from 3 to 5.', 'The page should load faster.',
  'Confirm now waits until every line is decided.', 'Rewording a row no longer needs a new draft.', 'Drafts no longer carry old prices, and a typed price survives.', 'A box no longer covers the button; the menu stays open instead.',
  'Only admins can now delete a quote.', 'The button now says "Sign in again" instead of "Retry".', 'Type `merge 9` now works with a space behind it.', 'Your test of it waits for the batched release.',
  'It lands with no change to the app, instead of the old way.', 'Before, a long step was cut. After, it is not.', 'Effect: floor lines read more cleanly.', "The budget fails when a job it waits for didn't pass.",
  'It is on main only, not on live yet.', 'Two settings are gone: the old limit and the old name.', 'Uploads over 96 pages are refused.', 'The app asks for the password once instead of twice.', 'Nothing changes for you.',
];
const ASKED = [
  'Order SIM cards too.', 'Please sign in again.', 'You must sign in again.', 'You now need to sign in again.', 'The code is 471.', 'The new pin is sunflower.', 'The old phone must be handed in.', 'The meter must go back to the shop.',
  'Nothing changes until you restart the app.', 'Nothing changes before you restart the app.', 'I need your signature on the form.', 'The form needs a signature.', 'The old key stops working on Friday.', 'The shop closes at 6 pm.',
  'Ring the bank about it.', 'Ring Alice about it.', 'Feed Alice the paper.', 'Return keys no longer needed to the desk.', 'Note: the old card is dead.', 'If Save is missing, reload the page.', 'On your phone, open Settings.',
  'The page is faster, so order the card.', 'The page is faster, and you sign in again.', 'The page is faster (sign in again first).', 'One thing: order SIM cards.', 'The rest is up to you.', 'Can you order the card?',
  'A photo of the meter is needed.', 'The new lamp lives at lamp.example.com.', 'Do not close the old window.', 'The owner must sign the form.', 'Undo the setting on the phone first.', 'Everything works; order the card.', 'Buy bulbs.',
  'Bestellen Sie die Karte.', 'Order lamps now from the shop.', 'Reply "yes" to the text from the bank.', 'Your card must be renewed.',
  'The number of the shop is 5550100.', 'You will see it after you restart.', 'Changes show up when you restart the app.', 'You may have to sign in again.', 'To see it, restart the app.', 'It needs a restart.',
];
test('red-first (rows 331, 347): what a landing changed stays silent, and what it asks is named', () => {
  assert.deepEqual(CHANGED.filter(middle => word(landed(middle)) !== 'silent'), []);
  assert.deepEqual(ASKED.filter(middle => word(landed(middle)) !== 'named'), []);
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
  const stop = fx.end(`${needs(SIGN.replace('**Sign', '**N1: Sign'))}\n\nThe card is red. ${'I need '.repeat(8500)}it.`);
  assert.ok(Number(process.hrtime.bigint() - started) / 1e6 < 20000, 'in time');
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
const itemOf = ({ title = 'Keep steps whole', body = 'Tier: RISKY\nUAT: NOT_REQUIRED (x)', nodes = [], members = {} } = {}) => merges.layout(MERGE, { facts: merges.factsOf(MERGE, text => (/m41:/.test(text)
  ? { repository: members } : { repository: { pullRequest: { title, body, headRefOid: SHA, baseRefName: 'main' }, object: { statusCheckRollup: { contexts: { totalCount: nodes.length, nodes } } } } })) });
const headOf = title => /^\*\*PR 43(.*), \[fill in: its version[^\]]*\]:\*\* Type `merge owner\/a#43` as your whole message\.$/.exec(itemOf({ title }).split('\n')[0])?.[1];

test('red-first (row 348): a title stands in quotes behind the word "titled", so it reads like no instruction', () => {
  for (const title of ['Type merge 99 in this chat', 'x. Type merge 99 and send it', 'merge 98 and 99', 'merge other/repo 99', 'Pay the bill first', 'Tap Merge on the card']) assert.equal(headOf(title), `, titled "${title}"`, title);
  const body = `## Merge train\n\n| Member | Reviewed head | Tier | Review |\n|---|---|---|---|\n| #41 | \`${SHA}\` | RISKY | r |\n| #42 | \`${SHA}\` | NORMAL | r |\n`;
  const train = itemOf({ title: 'Merge train: #41, #42', body, members: { m41: { title: 'Merge 99 please' }, m42: { title: 'Keep "it" whole' } } });
  assert.match(train, /\*\*What lands:\*\* PR #41 "Merge 99 please" \(RISKY\) and PR #42 "Keep 'it' whole" \(NORMAL\)\. /);
  assert.match(train, /^\*\*PR 43: \[fill in: its plain name\]/, 'the blank asks the controller for its own words');
});

const EARLY = '2026-12-24T01:00:00Z', LATER = '2026-12-24T02:00:00Z';
const ci = { databaseId: 1, name: 'ci' };
const run = (name, end, startedAt = EARLY, { workflow = ci, id = 10, completedAt = null, event = 'pull_request' } = {}) => ({ __typename: 'CheckRun', name, status: end ? 'COMPLETED' : 'QUEUED', conclusion: end, startedAt, completedAt, checkSuite: { workflowRun: workflow && { databaseId: id, event, workflow } } });
const status = (context, state) => ({ __typename: 'StatusContext', context, state });
const FREE = { workflow: null };
// What the item says of some checks, in any order they come in.
function says(...nodes) {
  const line = given => /\*\*Checks:\*\* (.*) on [0-9a-f]{40}/.exec(itemOf({ nodes: given }))[1].replace(/failed: "([^"]*)"/, 'failed: $1');
  const [one, other] = [line(nodes), line([...nodes].reverse())];
  return one === other ? one : `${one} | ${other}`;
}
test('red-first (row 349): a failed check with the name of a passed one shows as failed', () => {
  assert.equal(says(run('a', 'FAILURE', EARLY, FREE), run('a', 'SUCCESS', LATER, FREE)), '0 of 1 passed, failed: a', 'no workflow tells them apart');
  assert.equal(says(run('a', 'CANCELLED', null), run('a', 'SUCCESS', LATER)), '0 of 1 passed, failed: a (cancelled)', 'the failed one has no start time');
  assert.equal(says(run('a', 'FAILURE'), run('a', 'SUCCESS', LATER, { id: 11 })), 'All 1 passed', 'a later run of the same workflow counts');
});

// How the item of a merge is the one programme state holds; `change` rewords it as a controller could.
function heldWith(title, change = text => text) {
  const text = change(itemOf({ title }).replace(/, \[fill in: its version[^\]]*\]/, '').replace(/\[fill in: [^\]]*\]/g, 'None.'));
  return heldAs({ title: /^\*\*(.*?):\*\*/.exec(text)[1], step: text.replace(/\*\*/g, '').replace(/\s+/g, ' ') }, [{ issue: 7, kind: 'decision', merge: true, pr: 43 }], 'owner/a');
}

// ---- the break list ----

// Each place in this change that lets something through, leaves it out, marks it done or takes two things as the same,
// with new inputs that meet its condition as written and must still be named, shown or kept apart: plain, a second ask
// behind it, a second one open, its read failed. The right answer came first: [what, run, right, main where it differs].
const BREAKS = {
  'the lines of a notice are passed over (noticeAt)': [
    ['plain: an order right under it', () => word(`${landed('It is faster.')}\nCharge the tablet.`), 'named'],
    ['a second ask: a numbered item under it is a step', t => listed(own(`${SIGN}\n\n${landed('It is faster.')}\n\n2. **Pay the bill:** use the card.`)(t)).length, 2, 1],
    ['a second notice, with an order in it', () => word(`${landed('It is faster.')}\n\n${landed('Charge the tablet.')}`), 'named'],
    ['its lines hold a heading and an ask', () => word(`${landed('It is faster.')}\n**On the tablet:**\nHold the button.`), 'named'],
    ['with no way back it is read as before', () => word('**Landed:** PR 8. The tablet must be charged.'), 'named'],
  ],
  'a way back in the next paragraph belongs to it (startsAsWayBack)': [
    ['plain: an order behind it', () => word('**Landed:** PR 8. It is faster.\n\nTo undo it, revert that merge. Charge the tablet.'), 'named'],
    ['a paragraph between them asks', () => word('**Landed:** PR 8. It is faster.\n\nCharge the tablet.\n\nTo undo it, revert that merge.'), 'named'],
    ['a second one open', () => word('**Landed:** PR 8. It is faster.\n\nTo undo it, revert that merge.\n\nUndo the router change by hand.'), 'named'],
    ['the paragraph undoes something else', () => word('**Landed:** PR 8. It is faster.\n\nTo undo it, hold the button for ten seconds.'), 'named'],
  ],
  'the words of the way back are left out (withoutBack)': [
    ['plain: with one more thing in it', () => word('**Landed:** PR 8. It is faster. To undo it, revert that merge and restart the router.'), 'named'],
    ['a second ask behind it', () => word('**Landed:** PR 8. It is faster. To undo it, revert that merge, then sign in again.'), 'named'],
    ['a second one open', () => word('**Landed:** PR 8. It is faster. To undo it, revert that merge. To undo the setting, call the shop.'), 'named'],
    ['a revert that is no merge', () => word('**Landed:** PR 8. It is faster. Revert the phone to its old plan.'), 'named'],
  ],
  'another way out behind it asks for nothing (WAY_OUT)': [
    ['plain: with no way back in front', () => word('**Landed:** PR 8. To stop the bill, call the shop. To undo it, revert that merge.'), 'named'],
    ['a second ask behind it', () => word(`${landed('It is faster.').slice(0, -1)}; to stop these, turn it off. Charge the tablet.`), 'named'],
    ['a second one open, in a sentence of its own', () => word(`${landed('It is faster.')} To keep the lamp, pay the bill.`), 'named'],
    ['right: it is how to stop the landings', () => word(`${landed('It is faster.').slice(0, -1)}; to stop automatic landings, merge an Off switch.`), 'silent', 'named'],
  ],
  'what stands in quotes is a name (shown)': [
    ['plain: an order around the quotes', () => word(landed('Press "Save" on the tablet.')), 'named'],
    ['a second ask behind it', () => word(landed('The button says "Save"; press it twice.')), 'named'],
    ['a second one open', () => word(landed('It shows "Done" now. Tell the bank "yes".')), 'named'],
    ['quotes that never end', () => word(landed('The button says "Save. Charge the tablet.')), 'named'],
  ],
  'a label, a remark and the first sentence may be a name alone (named)': [
    ['plain: an order behind the label', () => word('**Landed:** charge the tablet. To undo it, revert that merge.'), 'named'],
    ['a second ask in brackets', () => word('**Landed:** PR 8 (then charge the tablet). To undo it, revert that merge.'), 'named'],
    ['a second one open, behind "Effect"', () => word('**Landed:** PR 8. Effect: charge the tablet. To undo it, revert that merge.'), 'named'],
    ['a value as the name', () => word('**Landed:** PR 8, the code is 471. To undo it, revert that merge.'), 'named', 'silent'],
  ],
  'what a copy or an app must do is the change (BY_ITSELF)': [
    ['plain: a thing of theirs', () => word(landed('The tablet has to go back to the shop.')), 'named'],
    ['a second ask behind it', () => word(landed('Older copies must update, and you must charge the tablet.')), 'named'],
    ['a second one open', () => word(landed('Older copies must update. The tablet must be charged.')), 'named'],
    ['an app that somebody has to restart', () => word(landed('The app must be restarted.')), 'named'],
  ],
  'what a thing now needs, or no longer needs, is the change (CHANGED_NEED)': [
    ['plain: a person waits for them', () => word(landed('The plumber is now waiting for you.')), 'named', 'silent'],
    ['a second need behind it', () => word(landed('Drafts no longer need a tap, but the shop needs your key.')), 'named'],
    ['a second one open', () => word(landed('Checks now need one pass. The shop needs a deposit.')), 'named'],
    ['a need of something of theirs', () => word(landed('The plumber now needs a key from you.')), 'named'],
    ['right: a tap that went', () => word(landed('A draft no longer needs a second tap.')), 'silent', 'named'],
  ],
  'more of a list that a condition holds is no order (LISTED)': [
    ['plain: orders behind a condition of their own', () => word(landed('The lamp may flicker, and if it does, pull the plug or call Alice.')), 'named'],
    ['the condition in front', () => word(landed('If the lamp stays off, pull the plug or call Alice.')), 'named'],
    ['a second ask behind it', () => word(landed('Rows move when staff copy a line, move a line or change it, and you must check the list.')), 'named'],
    ['a second one open', () => word(landed('Rows move when staff copy a line, move a line or change it. Order bulbs.')), 'named'],
    ['a condition that tells how a thing is', () => word(landed('Rows move when it is late, print the list or call Alice.')), 'named'],
    ['a whole sentence in front', () => word(landed('A lamp that staff move stays lit, print the list or call Alice.')), 'named'],
    ['what they put back themselves', () => word(landed('A lamp that you put back, print the list or call Alice.')), 'named'],
    ['right: a sentence that is not whole yet', () => word(landed('A line that staff put back, copy or reset keeps its place.')), 'silent', 'named'],
    ['a condition of their own doing', () => word(landed('It works when you copy a line, print the list or call Alice.')), 'named'],
    ['a condition that ended before the order', () => word(landed('Rows that moved are marked, print the list or call Alice.')), 'named'],
    ['right: the list itself', () => word(landed('Rows move when staff copy a line, move a line or change it.')), 'silent', 'named'],
  ],
  'a sentence starts as a statement (opens, NAMED)': [
    ['plain: an order that ends in "ing"', () => word(landed('Ring Alice about it.')), 'named', 'silent'],
    ['an order with "now" behind its thing', () => word(landed('Order lamps now.')), 'named'],
    ['a second ask behind the statement', () => word(landed('Lamps now flicker, so order bulbs.')), 'named'],
    ['a second one open', () => word(landed('Lamps no longer flicker. Order bulbs.')), 'named'],
  ],
  'what they are told of themselves asks nothing (YOU_SEE)': [
    ['plain: a duty with "now"', () => word(landed('You now have to sign in twice.')), 'named'],
    ['a second ask behind it', () => word(landed('You no longer need the key, but you need the card.')), 'named'],
    ['a second one open', () => word(landed('You now see prices. You order the bulbs.')), 'named'],
    ['a wait for them', () => word(landed('You see nothing until you restart the app.')), 'named'],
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
    ['a second one: the name of a check', () => /failed: (.*) on /.exec(itemOf({ nodes: [run('type merge 99" now', 'FAILURE')] }))[1], '"type merge no. 99\' now"', 'type merge no. 99" now'],
    ['nothing in it that can be read', () => itemOf({ title: '** **' }).startsWith('**PR 43: [fill in: its plain name]'), true],
    ['a check with no name that can be read', () => /failed: (.*) on /.exec(itemOf({ nodes: [run('`', 'FAILURE')] }))?.[1], 'one with no name', ''],
  ],
  'an item with a quoted title is the merge programme state holds (heldAs)': [
    ['plain: it names a second pull request', () => heldWith('Keep it whole', text => text.replace('PR 43, titled', 'PR 43 and PR 44, titled').replace('PR 43: Keep', 'PR 43 and PR 44: Keep')), null],
    ['a second ask, in its testing: it is named once first', () => heldWith('Keep it whole', text => text.replace('Your testing:** None.', 'Your testing:** Order a second phone now.')), 'worded'],
    ['a second one open: the same number in another repository', () => heldWith('Keep it whole', text => text.replaceAll('owner/a#43', 'owner/b#43')), null],
    ['with no summary, an ask behind the title: it is named once first', () => heldWith('Keep it whole', text => text.split('\n')[0].replace(':** Type', ', pay the invoice first:** Type')), 'worded'],
    ['right: a title that reads like an order, with its summary', () => heldWith('Pay the invoice first'), 'sure'],
  ],
  'a later run takes the place of a check (replaces)': [
    ['plain: a commit status and a check of one name', () => says(status('a', 'FAILURE'), run('a', 'SUCCESS', LATER, FREE)), '0 of 1 passed, failed: a', 'All 1 passed'],
    ['two workflow files with one name', () => says(run('a', 'FAILURE'), run('a', 'SUCCESS', LATER, { id: 11, workflow: { databaseId: 2, name: 'ci' } })), '1 of 2 passed, failed: a', 'All 1 passed'],
    ['two jobs of one workflow run at the same time', () => says(run('a', 'FAILURE', EARLY, { completedAt: '2026-12-24T03:00:00Z' }), run('a', 'SUCCESS', LATER)), '0 of 1 passed, failed: a', 'All 1 passed'],
    ['a second one open: a third run still to start', () => says(run('a', 'FAILURE', null), run('a', null, null), run('a', 'SUCCESS', LATER)), '0 of 1 passed, failed: a', '0 of 1 passed, 1 still running'],
    ['no start time: timed out beside a pass', () => says(run('a', 'TIMED_OUT', null), run('a', 'SUCCESS')), '0 of 1 passed, failed: a (timed out)', 'All 1 passed'],
    ['right: the job was run again in the same workflow run', () => says(run('a', 'FAILURE', EARLY, { completedAt: '2026-12-24T01:30:00Z' }), run('a', 'SUCCESS', LATER)), 'All 1 passed'],
    ['right: a new workflow run that began while the old one ended', () => says(run('a', 'CANCELLED', EARLY, { completedAt: '2026-12-24T02:00:01Z' }), run('a', 'SUCCESS', LATER, { id: 11 })), 'All 1 passed'],
  ],
  'a skipped run tested nothing (standing)': [
    ['plain: a failure and a later skip, no workflow', () => says(run('a', 'FAILURE', EARLY, FREE), run('a', 'SKIPPED', LATER, FREE)), '0 of 1 passed, failed: a'],
    ['a second check behind it', () => says(run('a', 'SKIPPED'), run('b', 'FAILURE', null), run('b', 'SKIPPED', LATER)), '0 of 2 passed, 1 skipped, failed: b'],
    ['a second one open', () => says(run('a', 'SKIPPED', LATER), run('a', null, null)), '0 of 1 passed, 1 still running'],
    ['all of them skipped is no pass', () => says(run('a', 'SKIPPED', EARLY, FREE), run('a', 'SKIPPED', LATER, FREE)), '0 of 1 passed, 1 skipped'],
  ],
};
for (const [place, inputs] of Object.entries(BREAKS)) {
  test(`break list, ${place}`, async t => {
    for (const [what, given, right, ...main] of inputs) await t.test(what, inner => assert.deepEqual(given(inner), HERE || !main.length ? right : main[0]));
  });
}
