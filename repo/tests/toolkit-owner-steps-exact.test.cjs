'use strict';

// What stands around a controller's Needs you list, and what programme state holds beside it (#1808 rows 314, 315 and
// 316, the second review of PR 2353, December 2026). Three rules:
//
// 1. Words after the last step are the step's only when it needs them, so old report text is never shown as a step, and
//    one step with other closing words stays one.
// 2. A step taken for the one programme state holds is that step for sure, or the controller is told of it once.
// 3. A group, a heading or an ask to start a gate that the list leaves out is named by the stop.
//
// `right` is the answer, written before the run. To run the file on another checkout: OWNER_STEPS_ROOT=<its folder>.
// On main before this change (11bfb76) every test marked red-first fails, and so does each break-list input whose
// `main` is not its `right`.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const ROOT = process.env.OWNER_STEPS_ROOT || path.join(__dirname, '..', '..');
const { ownerFormat } = require(path.join(ROOT, 'repo/scripts/toolkit-owner-format.cjs'));
const { questionsIn } = require(path.join(ROOT, 'repo/scripts/toolkit-owner-questions.cjs'));
const { OwnerSteps, listFault } = require(path.join(ROOT, 'repo/scripts/toolkit-owner-steps.cjs'));
const { NOW } = require(path.join(ROOT, 'repo/tests/support/owed-check-fixture.cjs'));
const { controller, shown } = require(path.join(ROOT, 'repo/tests/support/owner-lists-fixture.cjs'));

const T = '```';
const needs = (...items) => `**Needs you:**\n${items.map((text, index) => `${index + 1}. ${text}`).join('\n')}`;
const SIGN = '**Sign in to the store:** open store.example.com.';
const SIGN_LINE = 'Waiting on you: N1: Sign in to the store: open store.example.com.';
const listed = fx => fx.step(['list']).text.trim().split('\n');
const AGAIN = { stop_hook_active: true };
const HELD = {
  uat: { issue: 7, kind: 'uat', pr: 9, at_head: null, needs: null },
  merge: { issue: 7, kind: 'decision', merge: true, pr: 9, at_head: null, needs: null },
  decision: { issue: 7, kind: 'decision', pr: 9, at_head: null, needs: null },
  close_ok: { issue: 7, kind: 'close_ok', pr: 9, at_head: null, needs: null },
};

// ---- through the real check ----

test('red-first (row 314): closing words are not shown as the step, and the same step with others stays one', t => {
  const fx = controller(t);
  fx.end(`${needs(SIGN)}\n\nThe build of #7 is running.`);
  assert.deepEqual(shown(fx.end()), [SIGN_LINE]);
  for (const words of ['The review of #8 has started.', 'I moved `main` on.', 'Want me to merge PR 9?']) {
    assert.notEqual(fx.end(`${needs(SIGN)}\n\n${words}`).outcome, 'STEP_DROPPED', words);
    assert.deepEqual(listed(fx), ['N1: Sign in to the store: open store.example.com.'], words);
  }
});

test('red-first (row 314): a closing line that tells the owner to do something is named, not dropped', t => {
  const fx = controller(t);
  const stop = fx.end(`${needs(SIGN)}\n\nThen tap Allow.`);
  assert.equal(stop.outcome, 'STEP_UNCLEAR');
  assert.match(stop.output.reason, /no step holds them: "Then tap Allow\."\. Put what belongs to a step under it, indented by three spaces/);
  assert.equal(fx.end(needs(`${SIGN}\n\n   Then tap Allow.`), AGAIN).outcome, 'ALREADY_BLOCKED');
  assert.ok(listed(fx).includes('N2: Sign in to the store: open store.example.com. Then tap Allow.'));
});

// Steps as Toolkit 3.348.0 kept them, with the words behind the list, each its words or its fields.
const oldStep = step => ({ schema: 'toolkit.owner-step.v1', title: (step.step ?? step).split(': ')[0], asked_at: new Date(NOW).toISOString(), ...(step.step ? step : { step }) });
const keepOld = (folder, steps) => steps.forEach((step, at) => fs.writeFileSync(path.join(folder, `N${at + 1}.json`), `${JSON.stringify(oldStep(step))}\n`));
function keptBefore(fx, ...steps) {
  const folder = fx.folder.replace(/\.questions$/, '.steps');
  fs.mkdirSync(folder, { recursive: true });
  keepOld(folder, steps);
}
test('red-first (row 314): a step an older Toolkit kept with closing words is named until it is listed again, and heals under its own label', t => {
  const fx = controller(t);
  keptBefore(fx, 'Sign in to the store: open store.example.com. The build of #7 is running.');
  const first = fx.end();
  assert.equal(first.outcome, 'STEP_UNCLEAR');
  assert.match(first.output.reason, /N1 \("Sign in to the store"\) was kept by an older Toolkit, which kept words that stood after the list too\. Name each by its label and title/);
  assert.notEqual(fx.end(needs(SIGN), AGAIN).outcome, 'STEP_UNCLEAR');
  assert.deepEqual(listed(fx), ['N1: Sign in to the store: open store.example.com.']);
  assert.deepEqual(fx.end().outcome, 'REMINDED', 'and it is asked for no more');
});

test('red-first (review 1, M2): an old copy takes its new words by its label whatever the old ones held, and two alike become one', t => {
  const [code, twins] = [controller(t), controller(t)];
  keptBefore(code, 'Sign in to the store: open store.example.com. I moved `main` on.');
  assert.match(code.end().output.reason, /N1 \("Sign in to the store"\) was kept by an older Toolkit/);
  assert.doesNotMatch(code.end().output?.reason ?? '', /older Toolkit/, 'named once');
  code.end(needs('**N1: Sign in to the store:** open store.example.com.'), AGAIN);
  assert.deepEqual(listed(code), ['N1: Sign in to the store: open store.example.com.']);
  keptBefore(twins, 'Sign in to the store: open store.example.com. The build of #7 is running.', 'Sign in to the store: open store.example.com. The review of #8 has started.');
  assert.match(twins.end().output.reason, /two that come out the same become one/);
  twins.end(needs('**N1: Sign in to the store:** open store.example.com.', '**N2: Sign in to the store:** open store.example.com.'), AGAIN);
  assert.deepEqual(listed(twins), ['N1: Sign in to the store: open store.example.com.']);
});

test('red-first (review 1, M3): a copy an older Toolkit marked as held is named before it closes, and then closes', t => {
  const fx = controller(t);
  keptBefore(fx, { step: 'Test licence for #7: buy one in the store.', held: true });
  fx.net([], []);
  assert.match(fx.end().output.reason, /"N1: Test licence for #7: [^"]*" reads as a step programme state holds/);
  assert.deepEqual(fx.end(), { outcome: 'NOTHING_OWED', output: null });
  assert.deepEqual(listed(fx), ['No open steps.']);
});

test('red-first (review 1, M1 and L2): what is not clearly the controller\'s own is named by the stop, and a report is not', t => {
  for (const words of ['Order a second SIM card as well.', 'Not before Friday: the old store closes then.', '**Still to be done by you:**\n1. Run the installer on the computer.']) {
    const stop = controller(t).end(`${needs(SIGN)}\n\n${words}`);
    assert.equal(stop.outcome, 'STEP_UNCLEAR', words);
    assert.ok(stop.output.reason.includes(words.split('\n').at(-1)), stop.output.reason);
  }
  for (const words of ['Update: PR 9 passed its review.', 'Run 3 of the tests is green.', '**My next steps:**\n1. Update the task page.\n2. Run the tests.']) {
    assert.notEqual(controller(t).end(`${needs(SIGN)}\n\n${words}`).outcome, 'STEP_UNCLEAR', words);
  }
});

test('red-first (row 315): an own step that reads as the held one is named once, and one command makes it the owner\'s', t => {
  const fx = controller(t);
  fx.net([], [HELD.uat]);
  fx.end();
  const licence = needs('**Test licence for #7:** buy one in the store.');
  const stop = fx.end(licence);
  assert.equal(stop.outcome, 'STEP_UNCLEAR');
  assert.match(stop.output.reason, /"N1: Test licence for #7: [^"]*" reads as a step programme state holds, so the owner sees that record alone, and the copy closes with it\. If one asks for anything else, run node "[^"]+" step ready N<n>/);
  assert.doesNotMatch(fx.end(licence).output?.reason ?? '', /reads as a step programme state holds/, 'once');
  assert.deepEqual(fx.step(['ready', 'N1']), { code: 0, text: 'N1 is on the owner\'s list again.\n' });
  assert.ok(shown(fx.end()).includes('Waiting on you: N1: Test licence for #7: buy one in the store.'));
  fx.end(licence);
  fx.net([], []);
  assert.deepEqual(shown(fx.end()), ['Waiting on you: N1: Test licence for #7: buy one in the store.'], 'it does not close with the test');
});

test('red-first (row 315): a held copy is closed unsaid by nobody: it waits until a stop has named it', t => {
  const fx = controller(t);
  fx.end(needs('**Test licence for #7:** buy one in the store.'));
  fx.net([], [HELD.uat]);
  // A turn end that cannot stop: the app says one ran already, and this check made none.
  fx.end('.', AGAIN);
  fx.net([], []);
  assert.match(fx.end().output.reason, /"N1: Test licence for #7: [^"]*" reads as a step programme state holds/);
  assert.deepEqual(fx.end(), { outcome: 'NOTHING_OWED', output: null });
  assert.deepEqual(listed(fx), ['No open steps.']);
});

test('red-first (row 315): a held copy given more to do under its own label is judged again and shown', t => {
  const fx = controller(t);
  fx.end(needs('**Merge PR 9:** tap Merge.'));
  fx.net([], [HELD.merge]);
  fx.end(needs('**N1: Merge PR 9:** sign in to the host first, then tap Merge.'), AGAIN);
  assert.ok(shown(fx.end('.', AGAIN)).includes('Waiting on you: N1: Merge PR 9: sign in to the host first, then tap Merge.'));
});

test('red-first (row 316): a second group that starts again at 1 is named, and one under its own number is kept', t => {
  const fx = controller(t);
  const stop = fx.end('**Needs you:**\n\n**On the computer:**\n1. **Sign in:** open it.\n\n**On the phone:**\n1. **Trust it:** tap Trust.');
  assert.equal(stop.outcome, 'STEP_UNCLEAR');
  assert.match(stop.output.reason, /"\*\*On the phone:\*\* 1\. \*\*Trust it:\*\* tap Trust\."/);
  fx.end('**Needs you:**\n\n**On the computer:**\n1. **Sign in:** open it.\n\n**On the phone:**\n2. **Trust it:** tap Trust.', AGAIN);
  assert.deepEqual(listed(fx), ['N1: Sign in: open it. (On the computer)', 'N2: Trust it: tap Trust. (On the phone)']);
});

test('red-first (row 316): a start ask with other words behind it is sent back, as it is without them', t => {
  const fx = controller(t);
  for (const words of ['', '\n\nPR 8 merged at your tap.', '\n\nWhich do you want first?']) {
    assert.equal(fx.end(`${needs('**Start the fix builder:** reply "go" in a new message.')}${words}`).outcome, 'START_ASK', words);
  }
  assert.deepEqual(listed(fx), ['No open steps.']);
});

// ---- the tables ----

// What becomes of `replies`, each a text or what atTurnEnd takes: the steps the owner is shown at the end, and what the
// last stop says of the reply. `before` are steps an older Toolkit kept.
function after(replies, { before = [] } = {}) {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'owner-steps-'));
  try {
    const steps = new OwnerSteps({ folder, repository: 'acme/app', nowMs: NOW });
    keepOld(folder, before);
    let said = '', open = [];
    for (const reply of replies) {
      // `stops: false` is a turn end that could not stop, so nothing it had to name was said.
      const { stops = true, ...input } = typeof reply === 'string' ? { reply } : reply;
      const end = steps.atTurnEnd({ needsYou: ownerFormat.asksOwner(input.reply), ...input });
      open = end.open;
      // Every stop said so: what it named is told (the owed check runs this once it stopped).
      if (stops && listFault(end)) steps.told?.([...(end.taken ?? []), ...(end.aged ?? [])]);
      said = [ownerFormat.replyNote(input.reply)?.note, listFault(end)?.note, ...end.unread, ...end.failed.map(({ step }) => step)].filter(Boolean).join(' ');
    }
    return { steps: open.map(entry => entry.step), said };
  } finally { fs.rmSync(folder, { recursive: true, force: true }); }
}
// `words` are shown to the owner in a step ('kept'), said by the stop ('named'), or neither ('gone').
const fate = (words, replies, options) => { const { steps, said } = after([replies].flat(), options); return steps.some(step => step.includes(words)) ? 'kept' : said.includes(words) ? 'named' : 'gone'; };
const steps = (...replies) => after(replies).steps;
const tail = text => `${needs(SIGN)}\n\n${text}`;
const ONE = ['Sign in to the store: open store.example.com.'];
const holding = (kind, item) => [{ reply: needs(item), held: [HELD[kind]] }];

// Row 314 and 316: what stands after the last step, and what is a heading.
const READ = {
  'a paragraph the step needs is its own': [
    ['its words end in a colon', () => steps(tail('Tap Allow.').replace('open store.example.com.', 'do this:')), ['Sign in to the store: do this: Tap Allow.']],
    ['its title does', () => steps(needs('**Sign in:**\n\nOpen it.\n\nThen tap Allow.')), ['Sign in: Open it. Then tap Allow.']],
    ['it is indented', () => steps(tail('   The code is 4471.')), [`${ONE[0]} The code is 4471.`]],
    ['it is indented, behind a paragraph that is not the step\'s', () => steps(tail('The build is running.\n\n   The code is 4471.')), [`${ONE[0]} The code is 4471.`]],
    ['it leads to a code block', () => steps(tail(`In PowerShell:\n\n${T}\nclaude login\n${T}`)), [`${ONE[0]} In PowerShell: \`claude login\``]],
    ['it leads to one behind a report', () => steps(tail(`The build is running.\n\nThen run this\nin PowerShell:\n${T}\nclaude login\n${T}`)), [`${ONE[0]} Then run this in PowerShell: \`claude login\``]],
    ['an emoji points at it', () => steps(needs(`**Sign in:** do this ${String.fromCodePoint(0x1F447)}\n\nOpen it.`))[0].endsWith('Open it.'), true],
    ['a paragraph between two steps stays with the first', () => steps('**Needs you:**\n1. **Sign in:** open it.\n\nUse the work account.\n\n2. **Pay:** use the card.'), ['Sign in: open it. Use the work account.', 'Pay: use the card.']],
  ],
  'closing words are not': [
    ['a report, two, a question, how to answer', () => ['The build is running.', 'The build is running.\n\nI hold the third slot.', 'Want me to merge PR 9?', 'Reply like "1A".', 'You uncapped the lanes yourself.'].map(text => steps(tail(text))), Array(5).fill(ONE)],
    ['a report in bullets', () => steps(tail('- The build is running.\n- PR 8 landed.')), ONE],
    ['a report with an indented list under it', () => steps(tail('- PR 8: passed.\n\n  - Two rows on #8.')), ONE],
    ['nothing of it is said', () => after([tail('The build is running.\n\nI hold the third slot.')]).said, ''],
    ['one step, three turns, other words each time', () => steps(tail('The build is running.'), tail('The review is on.'), tail('PR 8 landed.')), ONE],
  ],
  'a heading with a remark is read': [
    ['in brackets, behind a comma or a dash, in three stars', () => ['**Needs you** (same two as before):', '**Needs you (1 step, 2 minutes):**', '**Needs you (1 step, 2 minutes)**', '**Needs you, two things:**', '**Needs you**, two things:', '## Needs you (same as before)', '## Needs you - two things', 'Needs you (same two as before):', '***Needs you:***', '*Needs you:*', '**Needs you now, two things:**', '**Needs you (2)** (same as before):'].map(heading => steps(`${heading}\n1. ${SIGN}`)), Array(12).fill(ONE)],
    ['right: words that only start so', () => ['Needs you to merge it.', '**Needs you** to merge it.', 'Needs you, as I said, to merge it.', '**Needs your OK, best first**', 'Needs youth (two):'].map(heading => steps(`${heading}\n1. ${SIGN}`)), Array(5).fill([])],
    ['right: a remark that nobody owes a step, over a report', () => steps('**Needs you** (nothing right now):\n\nWhat I did:\n1. Built it.'), []],
  ],
};
for (const [place, inputs] of Object.entries(READ)) for (const [what, run, right] of inputs) test(`${place}: ${what}`, () => assert.deepEqual(run(), right));

// The break list: each place that lets through, leaves out, closes or takes two as one, with inputs that meet its
// condition as coded and must still be shown or said. [what, run, right, main]: `main` is what 11bfb76 answers.
const either = found => (['kept', 'named'].includes(found) ? 'told' : found);
const told = (...args) => either(fate(...args));
const START = 'asks the owner to say "start" or "go" for a gate';
const between = words => `**Needs you:**\n1. ${SIGN}\n\n${words}\n\n2. **Trust it:** tap Trust.`;
const BREAKS = {
  'a closing paragraph is left off (withLater)': [
    ['it asks', () => told('tap Allow', tail('Then tap Allow.')), 'told', 'told'],
    ['the ask is its second sentence', () => told('tap Allow', tail('The build is running. Then tap Allow.')), 'told', 'told'],
    ['a second paragraph asks', () => told('Scan the code', tail('The build is running.\n\nScan the code with your phone.')), 'told', 'told'],
    ['its code block never ends', () => told('claude login', tail(`In PowerShell:\n${T}\nclaude login`)), 'told', 'told'],
    ['it leads to a plain value', () => told('id.example.com', tail('The address:\nid.example.com')), 'told', 'told'],
    ['it asks as a question', () => told('sign in twice', tail('Can you sign in twice?')), 'told', 'told'],
  ],
  'closing bullets are left off (withLater)': [
    ['they ask', () => told('Tap Allow', tail('- Open the app.\n- Tap Allow.')), 'told', 'told'],
    ['one asks behind a report', () => told('Tap Allow', tail('- The build is running.\n- Tap Allow.')), 'told', 'told'],
    ['the second list asks', () => told('Tap Allow', tail('- The build is running.\n\n- Tap Allow.')), 'told', 'told'],
    ['they carry only facts', () => told('4471', tail('- The code: 4471.')), 'told', 'told'],
  ],
  'a heading between two items is left off (isLabel)': [
    ['it asks', () => told('Restart the PC', between('**Restart the PC**')), 'told', 'told'],
    ['a second ask behind the place', () => told('Allow', between('**On the phone, tap Allow first:**')), 'told', 'told'],
    ['a fact behind the place', () => told('4471', between('**On the phone (code 4471):**')), 'told', 'told'],
    ['a condition', () => [told('work account only', between('**On the work account only:**')), told('5 pm', between('**Only after 5 pm:**'))], ['told', 'told'], ['told', 'told']],
  ],
  'a list under another heading is no step (outside)': [
    ['a second group', () => told('Trust it', `${needs(SIGN)}\n\n**On the phone:**\n1. **Trust it:** tap Trust.`), 'told', 'gone'],
    ['the second item of a group', () => told('Pay the bill', `${needs(SIGN)}\n\n**On the phone:**\n1. **Trust it:** tap Trust.\n2. Pay the bill.`), 'told', 'gone'],
    ['a group behind a report', () => told('Trust it', `${needs(SIGN)}\n\n**Running now:**\n- The build.\n\n**On the phone:**\n1. **Trust it:** tap Trust.`), 'told', 'gone'],
    ['a Markdown heading', () => told('Trust it', `${needs(SIGN)}\n\n### On the phone\n1. **Trust it:** tap Trust.`), 'told', 'gone'],
    ['details under a bold line', () => told('Details', `${needs('**Sign in:** open it.')}\n\n**Details:**\n- The account is the work one.`), 'told', 'gone'],
  ],
  'a line under a report, a question or a notice is no step (outside, AFTER_LIST)': [
    ['a step in a report', () => told('Tap Allow', `${needs(SIGN)}\n\n**Running now:**\n1. The build of #7.\n2. Tap Allow on the phone.`), 'told', 'gone'],
    ['a bill in a status', () => told('Pay the bill', `${needs(SIGN)}\n\n**Status:**\n1. Pay the bill for the store.`), 'told', 'gone'],
    ['a step behind a question\'s choices', () => told('sign in to it', `${needs(SIGN)}\n\n**Which store?**\n- **A. Old:** simpler.\n- **B. New:** faster.\n- Then sign in to it.`), 'told', 'gone'],
    ['a step in a landing notice', () => told('sign in to the shop', tail('Landed: PR 8. Now sign in to the shop.')), 'told', 'gone'],
    ['a step behind a lone dot', () => told('tap Allow', tail('.\n\nThen tap Allow.')), 'told', 'gone'],
  ],
  'a heading is not read, or says nothing is owed (needsYouRest, unreadHeadings)': [
    ['words of its own', () => told('do two things', `**Needs you** to do two things:\n1. ${SIGN}`), 'told', 'gone'],
    ['a line between it and the list', () => told('do two things', `**Needs you** to do two things:\n\nBoth are short.\n\n1. ${SIGN}`), 'told', 'gone'],
    ['nothing but new ones', () => told('Sign in', `**Needs you** (nothing new):\n1. ${SIGN}`), 'told', 'gone'],
    ['nothing hard', () => told('Sign in', `**Needs you, nothing hard:**\n1. ${SIGN}`), 'told', 'gone'],
    ['two of them, one read', () => told('do two things', `${needs('**Pay:** use the card.')}\n\n**Needs you** to do two things:\n1. ${SIGN}`), 'told', 'told'],
  ],
  'an ask to start is left off the list (startAsks)': [
    ['closing words that hide it', () => told(START, tail('PR 8 merged.').replace(SIGN, '**Start the next build:** send "go" as a new message.')), 'told', 'gone'],
    ['a step whose words open the ask', () => told('Sign in.', needs('Sign in.', 'Sign in. Then reply "go" to start the review of PR 5.')), 'told', 'told'],
    ['a lone dot behind it', () => told(START, `${needs('Reply "go" to start the review of PR 5.')}\n.`), 'told', 'gone'],
    ['an empty list beside it', () => told(START, `${needs('Reply "go" to start the review of PR 5.')}\n\n**Needs you:**`), 'told', 'gone'],
  ],
  'a kept step is taken for a shorter one (withClosingWords)': [
    ['more to do in it', () => told('tap Allow', [needs(SIGN)], { before: [`${ONE[0]} Then tap Allow.`] }), 'told', 'told'],
    ['a command in it', () => told('claude login', [needs(SIGN)], { before: [`${ONE[0]} \`claude login\``] }), 'told', 'told'],
    ['both are on the list', () => after([needs(SIGN, `${SIGN} The account is the work one.`)], { before: [`${ONE[0]} The account is the work one.`] }).steps.length, 2, 2],
    ['another step that starts the same', () => after([needs('**Pay:** use card')], { before: ['Pay: use card 4471 at the shop.'] }).steps.length, 2, 2],
  ],
  'a step is taken for the held one (heldAs)': [
    ['things with the word test', () => ['licence', 'folder', 'phone number', 'SIM', 'build'].map(what => told(`Test ${what}`, holding('uat', `**Test ${what} for #7:** get one.`))), Array(5).fill('told'), Array(5).fill('gone')],
    ['things with the word merge', () => ['permission', 'block', 'button', 'hold'].map(what => told(`Merge ${what}`, holding('merge', `**Merge ${what} for PR 9:** see Settings.`))), Array(4).fill('told'), Array(4).fill('gone')],
    ['a second ask in brackets, or behind it', () => ['**Merge PR 9 (pay the bill first):** tap Merge.', '**Merge PR 9:** raise the limit in Billing first.'].map(item => told('Merge PR 9', holding('merge', item))), ['told', 'told'], ['gone', 'gone']],
    ['a decision about money, and a close elsewhere', () => [told('Pick the card', holding('decision', '**Pick the card to pay for #7:** in Billing.')), told('Close the other task', holding('close_ok', '**Close the other task on the server for #7:** stop it there.'))], ['told', 'told'], ['gone', 'gone']],
    ['a title that is only the number', () => told('PR 9', holding('merge', '**PR 9:** merge the two accounts it names.')), 'told', 'gone'],
    ['what is held is not known', () => told('Test licence', [{ reply: needs('**Test licence for #7:** get one.'), held: null }]), 'told', 'told'],
  ],
  'a held copy is closed (settle)': [
    ['kept before, and no stop has named it', () => told('Test licence', [needs('**Test licence for #7:** get one.'), { reply: '.', held: [HELD.uat], stops: false }, { reply: '.', held: [] }]), 'told', 'gone'],
    ['listed while held, and no stop has named it', () => told('Test licence', [{ ...holding('uat', '**Test licence for #7:** get one.')[0], stops: false }, { reply: '.', held: [] }]), 'told', 'gone'],
    ['more to do under its label, then the record ends', () => told('sign in to the host', [needs('**Merge PR 9:** tap Merge.'), { reply: needs('**N1: Merge PR 9:** sign in to the host, then tap Merge.'), held: [HELD.merge] }, { reply: '.', held: [] }]), 'told', 'gone'],
    ['what is held cannot be read', () => told('Merge PR 9', [needs('**Merge PR 9:** tap Merge.'), { reply: '.', held: [HELD.merge] }, { reply: '.', held: null }, { reply: '.', held: [HELD.merge] }, { reply: '.', held: null }]), 'told', 'told'],
  ],
};
const HERE = !process.env.OWNER_STEPS_ROOT;
for (const [place, inputs] of Object.entries(BREAKS)) for (const [what, run, right, main] of inputs) {
  test(`break list, ${place}: ${what}`, () => assert.deepEqual(run(), HERE ? right : main));
}

// What stands behind the last step ("Sign in to the store: open store.example.com."), in every wording tried: `TOLD` must be
// kept or named, and `QUIET` must cost the controller no stop and add nothing to the step.
const heard = text => { const { steps, said } = after([tail(text)]); return steps.length !== 1 || steps[0] !== ONE[0] || said ? 'told' : 'quiet'; };
const CODE = `${T}\nclaude login\n${T}`;
const TOLD = {
  'an order in any verb': ['Order SIM cards too.', 'Hold the power button until the light is green.', 'Keep the computer open while the build runs.', 'Bring your ID card to the counter.', 'Stop the old server first.', 'Leave the second box unticked.', 'Skip this if the store shows your name already.', 'Wait for the green light before you sign in.', 'Do not close the old window.', 'Don\'t touch PR 9.', '> Order a second SIM card.', '- Order a second SIM card.', 'Also: order a second SIM card.', 'Nothing else, just order the card.'],
  'an order in a word that is also work': ['Test the installer on the computer.', 'Merge the two accounts first.', 'Review the draft contract.', 'Check the box marked New.', 'Release the hold on the domain.'],
  'an order in or behind a report': ['The build is running. Order a second SIM card as well.', 'The build is running, so order a second SIM card.', 'PR 8 passed; order the card.', 'The build is running.\n- Order a second SIM card.', 'Wait until the build is running, then sign in.', 'PR 8 landed. Order a second SIM card.', 'PR 8 landed: order a second SIM card.', 'Update: order a second SIM card.', 'Everything is done but the SIM card: order it.', 'I merged it, sign in again.', 'PR 9 is merged (sign in again).', 'Merged PR 9, order the card.', 'The task is done once you tap Allow.', 'ELI5 is off. Order the card.'],
  'a fact, a time or a duty': ['The code is 4471.', 'The code changed to 4471 after the release.', 'Status: the code is 4471.', 'Which store? The code is 4471.', 'The store moved to shop.example.com.', 'The password was changed.', 'It must be the work account, not the personal one.', 'Only the work account has access.', 'Not before Friday: the old store closes then.', 'Friday is the last day.', 'The gate code for the building changed.', 'The release form is stored in the blue folder.', 'It closes on 3 January.', 'Careful: this signs every other device out.', 'The record:\n\n| Name | Value |\n| --- | --- |\n| shop | 203.0.113.7 |'],
  'what the controller needs of them': ['PR 9 needs your signature on the contract.', 'The merge waits on the owner.', 'Reply "yes" to the text from the bank.', 'The release waits for you to pay the bill.', 'I need the code from you.', 'The review waits for your signature.', 'I merged PR 8 but you still have to sign the form.', 'I can\'t start until you order the card.', 'A. Order the card.', 'Order the card, OK?'],
  'a plain question about something else than the step (#1808 row 321)': ['Want me to merge PR 9?', 'Shall I restart it, or wait?'],
  'another heading': ['**Still to be done by you:**\n1. Run the installer on the computer.', '**On the phone:**\nHold the power button for ten seconds.', '**Reviews to read:**\n1. The draft contract.', '**Not done yet:**\n1. The installer on the computer.', '**Left for you:**\n1. The build of the shelf.', '**After the build landed:**\n1. Ring the supplier.', '**Running now:**\n- The build.\n\nOrder a second SIM card.', '**My next steps:**\n1. Run the tests.\n\nOrder a second SIM card.', '**Tasks:**\n1. Order the card.', '**What I need:**\n1. The card.', '**Held:**\n1. Order the card.', '**Done, now you:**\n1. Order the card.', '**Our plan:**\n1. You order the card.', '**Order a second SIM card**', '**Order a second SIM card**\nThe build is running.'],
  'a command': [`**On the phone:**\n${CODE}`, `- The build is running.\n\n  In PowerShell:\n  ${CODE.replace(/\n/g, '\n  ')}`, `Landed: PR 8.\n${CODE}`, `**What landed:**\n${CODE}`],
  'any other shape': ['---\nOrder the card.', '~~Order the card.~~', '[Order the card](https://github.com/x)', 'https://shop.example.com/pay', 'ORDER THE CARD', 'Bestellen Sie die Karte.', 'The build is running.Order the card.', 'Your turn.', '#9: sign the form.'],
};
const QUIET = {
  'a report': ['The build is running.', 'Both builds are running and the review is on.', 'PR 9 passed its review.', 'I\'ll merge it once CI is green.', 'I hold the third slot.', 'Nothing else is running.', 'No other task is queued.', 'Done.', 'Two rows closed.', 'Release 3.349.0 is out and the build of #7 started.', 'You uncapped the lanes yourself.', '#198 and #334: Wait for PR 504.'],
  'a report that starts with a word that also orders': ['Update: PR 9 passed its review.', 'Change since yesterday: two rows closed.', 'Run 3 of the tests is green.', 'Check 4 failed, and I am on it.', 'Update 3 of the plan is merged.', 'Test run 5 passed.', 'Review of PR 9: passed.', 'Open pull requests: 3.', 'Tests: all green.'],
  'a question and how to answer it': ['Want me to go ahead?', 'Which first?\n- A. The old one.\n- B. The new one.', 'Reply like "1A".'],
  'what Toolkit prints for itself': ['Starts on your next message: the review of PR 9.', `${T}toolkit-return\nverdict: PLAN_READY\n${T}`],
  'a notice and the sum-up': ['**ELI5:** you sign in, then I ship it.', 'PR 2061 landed under task auto-merge: undo with a revert.', '**Landed:** PR 2061, the lane rule. To undo it, revert that merge.', 'Merge train 2350 landed: two fixes.'],
  'a heading over the controller\'s own': ['**My next steps:**\n1. Update the task page.\n2. Run the tests.', '**What I do next:**\n- Open the pull request.\n- Merge it once CI is green.', '**Running now:**\n1. The build of #7.\n2. The review of PR 9.', '### What landed\n1. The lane rule.', '**In review:** PR 9 and PR 10.'],
};
for (const [right, table] of Object.entries({ told: TOLD, quiet: QUIET })) for (const [what, texts] of Object.entries(table)) {
  test(`siblings, ${what} is ${right}`, t => {
    const wrong = texts.filter(text => heard(text) !== right);
    t.diagnostic(`siblings: ${texts.length} tried, ${wrong.length} wrong`);
    assert.deepEqual(wrong, []);
  });
}
test('siblings, a remark of the heading is named when it may say how or when', () => {
  assert.equal(fate('not before Friday', `**Needs you** (not before Friday):\n1. ${SIGN}`), 'named');
  assert.equal(fate('work account only', `**Needs you, on the work account only:**\n1. ${SIGN}`), 'named');
  for (const heading of ['**Needs you** (same two as before):', '**Needs you (1 step, 2 minutes):**', '**Needs you, two things:**']) assert.equal(after([`${heading}\n1. ${SIGN}`]).said, '', heading);
});

// Steps 3.348.0 kept: named once, given their new words by their label alone, and never closed before they were named.
const OLD = `${ONE[0]} The build of #7 is running.`;
const OLD_STEPS = [
  ['by its label, its title said another way', () => steps1([needs('**N1: Sign in at the store:** open store.example.com.')], [OLD]), ['Sign in at the store: open store.example.com.']],
  ['by its label, kept with no title', () => steps1([needs('**N1: Sign in at the store.**')], ['Sign in at the store. The build: running.']), ['Sign in at the store.']],
  ['by its label, new code in it', () => steps1([needs('**N1: Sign in to the store:** run `login`.')], [`${ONE[0]} See \`main\`.`]), ['Sign in to the store: run `login`.']],
  ['by its label, put aside before', () => steps1([needs('**N1: Sign in to the store:** open store.example.com.')], [{ step: OLD, waits: { on: 'the card', since: new Date(NOW).toISOString() } }]), ONE],
  ['twins, the second named first', () => steps1([needs(SIGN.replace('**S', '**N2: S'), SIGN.replace('**S', '**N1: S'))], [OLD, `${ONE[0]} PR 8 landed.`]), ONE],
  ['three of a kind', () => steps1([needs(...[1, 2, 3].map(n => SIGN.replace('**S', `**N${n}: S`)))], [OLD, `${ONE[0]} PR 8 landed.`, `${ONE[0]} See \`main\`.`]), ONE],
  ['one more thing to do in it, no label', () => told('SIM card', [needs(SIGN)], { before: [`${ONE[0]} Order a second SIM card as well.`] }), 'told'],
  ['one more thing to do in it, by its label, before a stop named it', () => told('SIM card', [needs(SIGN.replace('**S', '**N1: S'))], { before: [`${ONE[0]} Order a second SIM card as well.`] }), 'told'],
  ['one more thing to do in the twin that closes', () => told('SIM card', [needs(SIGN.replace('**S', '**N1: S'), SIGN.replace('**S', '**N2: S'))], { before: [OLD, `${ONE[0]} Order a second SIM card as well.`] }), 'told'],
  ['another step under its label', () => told('open store.example.com', [needs('**N1: Pay the bill:** use the card.')], { before: [OLD] }), 'told'],
  ['another step under its label, which the list holds already', () => told('open store.example.com', [needs('**N1: Pay the bill:** use the card.')], { before: [OLD, 'Pay the bill: use the card.'] }), 'told'],
  ['held for its words, its record gone at once', () => told('Test licence', [{ reply: '.', held: [] }], { before: [{ step: 'Test licence for #7: buy one.', held: true }] }), 'told'],
  ['held for its words, its record there for one turn more', () => told('Test licence', [{ reply: '.', held: [HELD.uat] }], { before: [{ step: 'Test licence for #7: buy one.', held: true }] }), 'told'],
  ['held, what is held not known', () => told('Test licence', [{ reply: '.', held: null }], { before: [{ step: 'Test licence for #7: buy one.', held: true }] }), 'told'],
  ['on the list, then held and gone, with a stop that named it', () => after(['.', { reply: '.', held: [HELD.uat] }, { reply: '.', held: [] }], { before: ['Test licence for #7: buy one.'] }).steps, []],
  ['right: named once and no more', () => after(['.', '.'], { before: [OLD] }).said, ''],
  ['right: a step kept by this Toolkit needs its title too', () => after([needs(SIGN), needs('**N1: Pay the bill:** use the card.')]).steps.length, 2],
];
function steps1(replies, before) { return after(replies, { before }).steps; }
for (const [what, run, right] of OLD_STEPS) test(`old steps: ${what}`, () => assert.deepEqual(run(), right));

// The other checks that read the heading, each with a reply it must send back or read as the owner's, in the new forms.
const HEADINGS = ['**Needs you** (same two as before):', '**Needs you (1 step, 2 minutes):**', '**Needs you, two things:**', '***Needs you:***', '## Needs you - two things'];
test('every reply another check sends back under the plain heading is sent back under a heading with a remark', () => {
  for (const heading of HEADINGS) {
    const outcome = under => ownerFormat.replyNote(`${heading}\n${under}`)?.outcome;
    assert.equal(outcome('.'), 'EMPTY_NEEDS_YOU', heading);
    assert.equal(outcome('- **Merge PR 9:** tap Merge.'), 'EMPTY_NEEDS_YOU', heading);
    assert.equal(outcome(`1. ${SIGN}\n\n.`), 'DOT_ADDED', heading);
    assert.equal(outcome('1. Reply "go" to start the review of PR 5.'), 'START_ASK', heading);
    const [ask] = questionsIn(`${heading}\n1. **Question: Which store?**\n   - **A. Old:** simpler.\n   - **B. New:** faster.`);
    assert.equal(ask.owner, true, heading);
  }
});

test('right: a held step asked for by its number and nothing else is taken with no word', () => {
  const quiet = { merge: ['**Merge PR 9:** tap Merge on the card.', '**PR 9:** tap Merge on the card.', '**Merge PR 9 (programme file update):** type `merge 9`.', '**Merge PR #9:** Merge https://github.com/acme/app/pull/9.'], uat: ['**Test #7:** open the page, then tap Pay.', '**Try PR 9:** open the page.'], decision: ['**Your call on #7:** old or new.'], close_ok: ['**Close #7 as done:** say yes.'] };
  for (const [kind, asks] of Object.entries(quiet)) for (const ask of asks) assert.deepEqual(after(holding(kind, ask)), { steps: [], said: '' }, ask);
});

test('the words around the list are read in time however long they are', () => {
  const size = 60000;
  const hostile = { paragraphs: tail('The build.\n\n'.repeat(size / 12)), bullets: tail('- Tap it.\n\n'.repeat(size / 11)), marks: tail('?'.repeat(size).concat('x')), stars: tail('**'.repeat(size / 2)), leads: tail(`${'then '.repeat(size / 5)}x`),
    ...Object.fromEntries(['so ', 'PR 8 ', 'PR 8 landed. ', 'run 3 of ', 'a: ', 'a.', 'aa-', ' - ', 'I moved it, ', '(it) ', '""'].map(words => [`words ${words}`, tail(words.repeat(size / words.length))])),
    clauses: tail(`${'once '.repeat(size / 5)}x`), brackets: `**Needs you** ${'('.repeat(size)}`, headings: `${'**Needs you** to\n'.repeat(size / 16)}1. x`, groups: `${needs(SIGN)}\n\n${'**On it:**\n1. Tap it.\n\n'.repeat(size / 24)}` };
  for (const [name, reply] of Object.entries(hostile)) {
    const started = process.hrtime.bigint();
    after([{ reply, held: [HELD.merge] }]);
    assert.ok(Number(process.hrtime.bigint() - started) / 1e6 < 5000, name);
  }
});
