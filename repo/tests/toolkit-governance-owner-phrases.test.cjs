'use strict';

// What an owner's answer with more words in it means (#1546 rows 187, 188, 227 and 228): one table of phrases for the one reading of
// them (toolkit-governance-reading.cjs), put through the check in front of every write with the owner's words handed to it,
// then the same through the real prompt check and the real commands, on a fixture GitHub that records every write. A
// phrase that is read wrong is added to the table. When such a question has to stay open is
// toolkit-governance-answer-moments.test.cjs's.

const assert = require('node:assert/strict');
const test = require('node:test');

const { AnswerCheck } = require('../scripts/toolkit-governance-later-words.cjs');
const { AnswerError, STEP, parseStep } = require('../scripts/toolkit-governance-journey.cjs');
const { parseChange } = require('../scripts/toolkit-governance-summary.cjs');
const turnoff = require('../scripts/toolkit-governance-turnoff.cjs');
const { answers, run, says } = require('./support/governance-summary-fixture.cjs');
const { agreed, repository, send, STILL } = require('./support/governance-later-words-fixture.cjs');

const CURLY = '\u2019';

// ---- the phrases: rows 187, 188, 227 and 228 ----

// Every family of words an owner may answer with: [the message, as the answer to "Fix the drifted GitHub settings?" where
// the agent sends 1A, as the reply to "Still go ahead?" where it sends A (B where the message is a no), and the same where
// it sends the words as given]. 'yes' writes and asks nothing, 'asks' writes nothing and asks, 'no' writes nothing and
// ends it. Only a message the reading knows all of is an answer: what it does not know asks.
const FAMILIES = {
  'a plain yes, with words that change nothing': [
    ['Yes, fix them', 'yes', 'yes', 'yes'],
    ['yes do it', 'yes', 'yes', 'yes'],
    ['Yes, still go ahead', 'yes', 'yes', 'yes'],
    ['yep, looks good to me', 'yes', 'yes', 'yes'],
    ['yep and go ahead', 'yes', 'yes', 'yes'],
    ['option A', 'yes', 'yes', 'yes'],
    ['1) A', 'yes', 'yes', 'yes'],
    ['A (yes)', 'yes', 'yes', 'yes'],
    ['1A looks good', 'yes', 'yes', 'yes'],
    ['1A \u{1F44D}', 'yes', 'yes', 'yes'],
    [`Yes, that${CURLY}s fine - go ahead with it`, 'yes', 'yes', 'yes'],
    ['yes, fix the settings', 'yes', 'yes', 'yes'],
    ['go ahead and fix the settings', 'yes', 'yes', 'yes'],
    ['yeah please do', 'yes', 'yes', 'yes'],
    ['yeah let\'s do it', 'yes', 'yes', 'yes'],
    ['yes lets do it', 'yes', 'yes', 'yes'],
    ['yep that works', 'yes', 'yes', 'yes'],
    ['yup sounds great', 'yes', 'yes', 'yes'],
    ['yeah sounds great', 'yes', 'yes', 'yes'],
    ['yes, all of them', 'yes', 'yes', 'yes'],
    ['yes, proceed', 'yes', 'yes', 'yes'],
    ['approved, apply the fix', 'yes', 'yes', 'yes'],
    ['go ahead with the settings', 'yes', 'yes', 'yes'],
    ['confirmed', 'yes', 'yes', 'yes'],
    ['yes, I confirm', 'yes', 'yes', 'yes'],
    ['yes, confirm', 'yes', 'yes', 'yes'],
    ['I\'ll go with A', 'yes', 'yes', 'yes'],
    ['let\'s fix em', 'yes', 'yes', 'yes'],
    ['do it right now', 'yes', 'yes', 'yes'],
    ['do it then', 'yes', 'yes', 'yes'],
    ['Ok fix', 'yes', 'yes', 'yes'],
    // An "ok" says yes only where the agent reads it as one.
    ['ok', 'yes', 'yes', 'asks'],
    ['sure, please', 'yes', 'yes', 'asks'],
    ['okay can', 'yes', 'yes', 'asks'],
  ],
  // Said to a question that marks one choice as its pick. "Still go ahead?" marks none, so there each asks.
  'a short yes to the marked pick': [
    ['Your pick', 'yes', 'asks', 'asks'],
    ['Rec', 'yes', 'asks', 'asks'],
    ['Ok rec', 'yes', 'asks', 'asks'],
    ['yep ur pick', 'yes', 'asks', 'asks'],
    ['go with your recommendation', 'yes', 'asks', 'asks'],
    ['A. Yes (my pick)', 'yes', 'asks', 'asks'],
    ['ok thanks', 'yes', 'asks', 'asks'],
    ['ok thats good', 'yes', 'asks', 'asks'],
    ['your pick, but not the rulesets', 'asks', 'asks', 'asks'],
    ['what\'s your pick?', 'asks', 'asks', 'asks'],
    ['my pick is B', 'asks', 'asks', 'asks'],
    ['your pick next sprint', 'asks', 'asks', 'asks'],
  ],
  'a request to check or confirm': [
    ['please confirm', 'asks', 'asks', 'asks'],
    ['confirm', 'asks', 'asks', 'asks'],
    ['please confirm that\'s right', 'asks', 'asks', 'asks'],
    ['confirm it\'s fine', 'asks', 'asks', 'asks'],
    ['confirm that works', 'asks', 'asks', 'asks'],
    ['yes, please confirm it looks good', 'asks', 'asks', 'asks'],
    ['confirmed?', 'asks', 'asks', 'asks'],
  ],
  'a yes with more words': [
    ['yep and', 'asks', 'asks', 'asks'],
    ['yes, I will do it', 'asks', 'asks', 'asks'],
    ['yes, update the programme file', 'asks', 'asks', 'asks'],
    ['go ahead with the release', 'asks', 'asks', 'asks'],
    ['do it for the other repo', 'asks', 'asks', 'asks'],
    ['go ahead and update the programme file', 'asks', 'asks', 'asks'],
    // Going on with the work after it is no part of the answer.
    ['do it and then carry on with the build', 'yes', 'yes', 'yes'],
    ['go ahead and carry on with the build', 'yes', 'yes', 'yes'],
    ['do it and let me know', 'yes', 'yes', 'yes'],
    // Any other job beside it is: it may be all they said yes to.
    ['go ahead and show me what changes', 'asks', 'asks', 'asks'],
    ['go ahead and do a dry run', 'asks', 'asks', 'asks'],
    ['go ahead and fix the codeql one', 'asks', 'asks', 'asks'],
    ['go ahead and drop it', 'asks', 'asks', 'asks'],
    ['do it, then ask me about the docs', 'asks', 'asks', 'asks'],
    ['do it and merge the other one', 'asks', 'asks', 'asks'],
    ['go ahead with the settings page', 'asks', 'asks', 'asks'],
    ['yes, I\'ll choose', 'asks', 'asks', 'asks'],
    ['yes, I\'ll take all of them', 'asks', 'asks', 'asks'],
  ],
  'a yes to one part, or with something held back': [
    [`fix the settings, don${CURLY}t touch the rulesets`, 'asks', 'asks', 'asks'],
    ['fix the settings, dont touch the rulesets', 'asks', 'asks', 'asks'],
    ['yep, rulesets stay as they are', 'asks', 'asks', 'asks'],
    ['fix them, the rulesets are mine', 'asks', 'asks', 'asks'],
    ['yes, apart from the merge settings', 'asks', 'asks', 'asks'],
    ['fix the first one', 'asks', 'asks', 'asks'],
    ['fix the settings minus codeql', 'asks', 'asks', 'asks'],
    ['do it and leave the rulesets', 'asks', 'asks', 'asks'],
  ],
  'a condition': [
    ['go ahead once the release is out', 'asks', 'asks', 'asks'],
    ['fix them if the tests pass', 'asks', 'asks', 'asks'],
    ['fix the settings if the tests pass', 'asks', 'asks', 'asks'],
    ['do it when I say so', 'asks', 'asks', 'asks'],
    ['go ahead and tell me first what changes', 'asks', 'asks', 'asks'],
    ['approved and subject to the tests passing', 'asks', 'asks', 'asks'],
    ['approved then, subject to the tests passing', 'asks', 'asks', 'asks'],
    ['go ahead and pending review', 'asks', 'asks', 'asks'],
  ],
  'a time': [
    ['fix them tomorrow', 'asks', 'asks', 'asks'],
    ['fix the settings tomorrow', 'asks', 'asks', 'asks'],
    ['fix them later', 'asks', 'asks', 'asks'],
    ['yes, right after the release', 'asks', 'asks', 'asks'],
    ['yep, for now', 'asks', 'asks', 'asks'],
    ['do it now', 'yes', 'yes', 'yes'],
    ['go ahead and at 5pm', 'asks', 'asks', 'asks'],
    ['fix the settings next sprint', 'asks', 'asks', 'asks'],
  ],
  'a question or a doubt': [
    ['yes?', 'asks', 'asks', 'asks'],
    ['fix them?', 'asks', 'asks', 'asks'],
    ['fix the settings?', 'asks', 'asks', 'asks'],
    ['what does it change?', 'asks', 'asks', 'asks'],
    ['fix them, I guess', 'asks', 'asks', 'asks'],
  ],
  'a no': [
    ['no thanks', 'asks', 'no', 'no'],
    ['B please', 'asks', 'no', 'no'],
    ['No.', 'asks', 'no', 'no'],
    ['B. No', 'asks', 'no', 'no'],
    ['no, all good', 'asks', 'no', 'no'],
    ['nah', 'asks', 'asks', 'asks'],
    ['of course not', 'asks', 'asks', 'asks'],
  ],
  'a change of mind, or a yes and a no in one': [
    ['no, go ahead', 'asks', 'asks', 'asks'],
    ['yes, B', 'asks', 'asks', 'asks'],
    ['cancel that', 'asks', 'asks', 'asks'],
    ['forget it', 'asks', 'asks', 'asks'],
    ['yes, cancel it', 'asks', 'asks', 'asks'],
  ],
  'a remark about how things are': [
    ['it\'s fine now, thanks', 'asks', 'asks', 'asks'],
    ['all good now, thanks', 'asks', 'asks', 'asks'],
    ['that\'s right', 'asks', 'asks', 'asks'],
    ['correct', 'asks', 'asks', 'asks'],
    ['that works', 'asks', 'asks', 'asks'],
    ['sounds great', 'asks', 'asks', 'asks'],
    ['absolutely fine now, thanks', 'asks', 'asks', 'asks'],
    ['yes, all good now', 'asks', 'asks', 'asks'],
  ],
  'thanks': [
    ['thanks', 'asks', 'asks', 'asks'],
    ['good, thanks', 'asks', 'asks', 'asks'],
    ['yes pls, thanks', 'yes', 'yes', 'yes'],
  ],
};

// The check in front of every write, with `message` as the owner's own and `later` said since. What Toolkit's records
// would give it is handed over; reading the message is all its own.
const check = (message, asked = null, later = []) => new AnswerCheck({ print: () => {}, yes: () => ({ spend() {}, wroteSince: () => [] }), replies: { session: 'chat',
  asked: () => asked, drop() {}, rearm() {}, claim: () => asked, words: { since: () => later, between: () => [], whole: () => message } } });
const STATE = { repository_id: 'repository' }, FIX = { chosen: { fix: 'yes' }, parse: text => parseChange(text, { fix: true }), plain: { chosen: { fix: 'yes' }, marked: true }, first: '1A', to: [], sender: {} };
const first = async (message, answer = {}) => ((await check(message).under(STATE, { ...FIX, ...answer }, () => 'written')).result ? 'yes' : 'asks');
const reply = (message, sent) => {
  const { entry, instead } = check(message, { question: 'still', answer: '1A', kind: 'settings', about: 'settings' }).replied(STATE, { sender: {} }, sent);
  return instead ? 'asks' : entry === false ? 'no' : entry ? 'yes' : 'asks';
};

for (const [family, phrases] of Object.entries(FAMILIES)) {
  test(`red-first: ${family}: each phrase is read as listed, as an answer and as the reply to "Still go ahead?"`, async () => {
    const read = [];
    for (const [message, , still] of phrases) read.push([message, await first(message), reply(message, still === 'no' ? 'B' : 'A'), reply(message, message)]);
    assert.deepEqual(read, phrases);
  });
}

// What is read for one answer (`given`), for each [message, what Toolkit does with it].
const readAs = async (given, said) => assert.deepEqual(await Promise.all(said.map(async ([message]) => [message, await first(message, given)])), said);
test('red-first: a change asked for in words is read whole, like a yes', async () => {
  await readAs({ chosen: { liveLanes: 5 }, parse: text => parseChange(text, { table: [{ key: 'lanes', change: { lanes: 9 } }] }), plain: null, first: 'live lanes 5' }, [
    ['make it 5 lanes', 'yes'], ['5 lanes please', 'yes'], ['change the live lanes to 5', 'yes'], ['use 5 lanes', 'yes'], ['lanes 5', 'yes'], ['make it 5 lanes tomorrow', 'asks'], ['make it 5 lanes if the laptop copes', 'asks'],
    ['5 lanes?', 'asks'], ['5 lanes, but not yet', 'asks'], ['5 lanes next sprint', 'asks'], ['explain the lanes', 'asks'], ['make it 4 lanes', 'asks'],
  ]);
  for (const [to, on] of [['on', 'enable'], ['off', 'disable']]) {
    await readAs({ chosen: { taskAutoMerge: to }, parse: text => parseChange(text, {}), plain: null, first: `task auto-merge ${to}` }, [
      [`${on} auto-merge please`, 'yes'], [`switch ${to} task auto-merge`, 'yes'], [`turn auto-merge ${to}`, 'yes'], [`${on} auto-merge next sprint`, 'asks'], [`don't ${on} auto-merge`, 'asks'], ['explain auto-merge', 'asks'],
    ]);
  }
});

// Row 228: every card is read the same. `step` is the real card, `value` what its A says, the choice it marks as its pick.
const card = (step, value, options = {}) => { const parse = text => parseStep(step, text, options), chosen = parse('A'); assert.equal(chosen.value, value); return { chosen, parse, plain: { chosen, marked: true }, first: 'A' }; };
test('red-first: the turn-off, turn-on, auto-merge and store cards read an answer like any other question', async () => {
  await readAs(card(turnoff.STEPS.pr, 'off'), [
    ['A', 'yes'], ['turn it off please', 'yes'], ['yes, turn it off', 'yes'], ['ok turn it off', 'yes'], ['do it', 'yes'], ['ok', 'yes'], ['Your pick', 'yes'], ['ok thanks', 'yes'],
    ['turn it off next sprint', 'asks'], ['turn it off at 5pm', 'asks'], ['turn it off for the test repo', 'asks'], ['turn it off and show me what goes', 'asks'],
    ['explain it', 'asks'], ['what does it delete', 'asks'], ['thanks', 'asks'], ['it\'s fine now, thanks', 'asks'], ['whatever', 'asks'], ['fix it', 'asks'],
  ]);
  await readAs(card(turnoff.STEPS.closed, 'keep'), [['put them back please', 'yes'], ['yes', 'yes'], ['put them back next sprint', 'asks'], ['explain it', 'asks']]);
  await readAs(card(turnoff.STEPS.app, 'keep'), [['keep it please', 'yes'], ['rec', 'yes'], ['keep it until the release', 'asks']]);
  await readAs(card(STEP.governance, 'yes'), [['yeah let\'s do it', 'yes'], ['yes, turn it on', 'yes'], ['turn it on', 'yes'], ['it\'s fine now, thanks', 'asks'], ['tomorrow maybe', 'asks'], ['explain it', 'asks']]);
  await readAs(card(STEP.governance, 'yes', { disabled: true }), [['turn it back on', 'yes'], ['turn it on next sprint', 'asks']]);
  await readAs(card(STEP['auto-merge'], 'on'), [['turn it on', 'yes'], ['on for docs', 'asks']]);
  await readAs(card(STEP.store, 'use'), [['use it', 'yes'], ['yes, use it', 'yes'], ['Rec', 'yes'], ['use it for now', 'asks'], ['use mine', 'asks'], ['explain it', 'asks']]);
});

test('red-first: a yes is one only to what the question asks, never to the other choice sent for it', async () => {
  const closed = card(turnoff.STEPS.closed, 'keep');
  await readAs({ ...closed, chosen: { value: 'off' }, first: 'B' }, [['yes', 'asks'], ['ok', 'asks'], ['your pick', 'asks'], ['turn it off', 'yes']]);
  // Turn governance off first? marks no pick.
  const all = { chosen: { turnOff: 'one two' }, parse: text => { if (!/^(?:A|turn off all|yes)$/i.test(text) || /yes/i.test(text)) throw new AnswerError(text); return { turnOff: 'one two' }; }, plain: { chosen: { turnOff: 'one two' }, marked: false }, first: 'A' };
  await readAs(all, [['yes', 'yes'], ['ok, turn off all', 'yes'], ['your pick', 'asks'], ['ok thanks', 'asks'], ['turn off all next sprint', 'asks'], ['thanks all', 'asks']]);
  await readAs({ ...all, chosen: { turnOff: 'one' }, first: 'B one' }, [['yes', 'asks'], ['ok', 'asks']]);
});

// The same through the real prompt check and the real commands.
test('red-first: a yes with a condition, a time or a question beside it writes nothing and asks, through the real commands', async t => {
  const { ctx, github } = repository(t);
  await run(ctx, ['setup']);
  for (const message of ['go ahead once the release is out', 'fix them?', 'please confirm that\'s right', 'go ahead and show me what changes', 'approved and subject to the tests passing', 'yes, I\'ll choose']) {
    const { out } = await send(ctx, says(ctx, message), '1A');
    assert.deepEqual(github.writes, [], message);
    assert.match(out, STILL, message);
    await answers(ctx, 'B');
  }
});

test('red-first: a remark about how things are is no yes to "Still go ahead?", through the real commands', async t => {
  const { ctx, github } = repository(t);
  await run(ctx, ['setup']);
  const context = says(ctx, '1A');
  says(ctx, 'cancel that');
  assert.match((await send(ctx, context, '1A')).out, STILL);
  for (const [message, sent] of [['that\'s right'], ['good, thanks'], ['it\'s fine now, thanks', 'A'], ['please confirm that\'s right', 'A'], ['Your pick', 'A']]) {
    const { out } = await send(ctx, says(ctx, message), sent || message);
    assert.deepEqual(github.writes, [], message);
    assert.match(out, STILL, message);
  }
  await answers(ctx, 'A');
  assert.equal(github.writes.length, 1, 'a plain yes settles it');
});

test('red-first: a yes in everyday words is used at once, through the real commands', async t => {
  for (const message of ['yup sounds great', 'Your pick', 'ok thanks', 'go ahead with the settings']) {
    const { ctx, github } = repository(t);
    await run(ctx, ['setup']);
    const { out } = await send(ctx, says(ctx, message), '1A');
    assert.doesNotMatch(out, STILL, message);
    assert.equal(github.writes.length, 1, message);
  }
});

test('red-first: a clear yes is used at once and one that holds something back is asked about, through the real commands', async t => {
  for (const [message, writes] of [['Yes, fix them', 1], [`fix the settings, don${CURLY}t touch the rulesets`, 0], ['yep, rulesets stay as they are', 0]]) {
    const { ctx, github } = repository(t);
    await run(ctx, ['setup']);
    const { out } = await send(ctx, says(ctx, message), '1A');
    assert.equal(github.writes.length, writes, message);
    assert.equal(STILL.test(out), !writes, out);
    if (!writes) assert.match(out, /^Answer with a plain A or B: /m);
  }
});

test('red-first: a yes in words ends the question also where the agent sends the words, and for a yes that stands', async t => {
  for (const standing of [false, true]) {
    const { ctx, github } = standing ? await agreed(t) : repository(t);
    if (standing) { says(ctx, 'thanks'); await run(ctx, ['setup']); } else {
      await run(ctx, ['setup']);
      const context = says(ctx, '1A');
      says(ctx, 'thanks');
      await send(ctx, context, '1A');
    }
    const { out } = await answers(ctx, 'Yes, fix them');
    assert.doesNotMatch(out, STILL);
    assert.equal(github.writes.length, 1);
  }
});

test('a polite yes or no said later counts only where it was typed to that question', async () => {
  for (const [text, to, no] of [['no thanks', 'still', true], ['no thanks', 'other', false], ['yes, do it', 'other', false], ['no, do it', 'still', false]]) {
    const { more } = await check('1A', null, [{ text, to, here: false }]).under(STATE, { ...FIX, to: ['still'], asked: 'still' }, () => 'written');
    assert.equal(more.no, no, `${text} to ${to}`);
    assert.deepEqual(more.said, [text]);
  }
});

// ---- row 192: what Toolkit says about an answer it reads so, and then does ----

test('red-first: after a failed read Toolkit does with a kept answer what it said it would', async t => {
  // [the owner's message, the answer the agent sends, whether Toolkit asks, what is written].
  for (const [message, sent, asks, writes] of [['yes, fix the settings', '1A', true, 0], ['Yes, fix them', '1A', false, 1], ['no thanks, leave them', '1B', false, 0],
    ['please fix the settings next sprint', 'fix the settings', true, 0], ['Yes, fix them', 'fix the settings', false, 1]]) {
    const { ctx, github, load } = repository(t);
    await run(ctx, ['setup']);
    const context = says(ctx, message);
    load.busy = true;
    const { out } = await send(ctx, context, sent);
    assert.equal(/asks you whether it still goes ahead, and writes nothing before you say yes/.test(out), asks, out);
    load.busy = false;
    const after = await run(ctx, ['setup']);
    assert.equal(STILL.test(after.out), asks, after.out);
    assert.equal(github.writes.length, writes, message);
    if (!asks) continue;
    await answers(ctx, 'A');
    assert.equal(github.writes.length, 1, 'their yes settles it');
  }
});
