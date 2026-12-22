'use strict';

// What an owner's answer with more words in it means (#1546 rows 186 to 188 and 190 to 193): one table of phrases for
// the one reading of them (toolkit-governance-reading.cjs), put through the check in front of every write with the owner's
// words handed to it, then the same and each moment such a question has to stay open through the real prompt check and
// the real commands, on a fixture GitHub that records every write. A phrase that is read wrong is added to the table.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const { AnswerCheck } = require('../scripts/toolkit-governance-later-words.cjs');
const { AnswerError } = require('../scripts/toolkit-governance-journey.cjs');
const { parseChange } = require('../scripts/toolkit-governance-summary.cjs');
const { userStateDirectory } = require('../scripts/toolkit-user-state.cjs');
const { answers, otherChat, run, says, SESSION } = require('./support/governance-summary-fixture.cjs');
const { agreed, quoted, removeChat, repository, send, STILL } = require('./support/governance-later-words-fixture.cjs');
const { runProbe } = require('./support/probe-runner.cjs');

const CURLY = '\u2019';

// ---- the phrases: rows 187 and 188 ----

// Every family of words an owner may answer with: [the message, as the answer to "Fix the drifted GitHub settings?" where
// the agent sends 1A, as the reply to "Still go ahead?" where it sends A (B where the message is a no), and the same where
// it sends the words as given]. 'yes' writes and asks nothing, 'asks' writes nothing and asks, 'no' writes nothing and
// ends it. What the reading does not know asks.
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
    // An "ok" says yes only where the agent reads it as one.
    ['ok', 'yes', 'yes', 'asks'],
    ['sure, please', 'yes', 'yes', 'asks'],
  ],
  'a yes with more words': [
    ['yep and', 'asks', 'asks', 'asks'],
    ['yes, I will do it', 'asks', 'asks', 'asks'],
    ['yes, update the programme file', 'asks', 'asks', 'asks'],
    ['go ahead with the release', 'asks', 'asks', 'asks'],
    ['do it for the other repo', 'asks', 'asks', 'asks'],
    ['go ahead and update the programme file', 'asks', 'asks', 'asks'],
    // A job of its own beside it is no part of the answer.
    ['do it and then carry on with the build', 'yes', 'yes', 'asks'],
    ['go ahead and carry on with the build', 'yes', 'yes', 'asks'],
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
  ],
  'a time': [
    ['fix them tomorrow', 'asks', 'asks', 'asks'],
    ['fix the settings tomorrow', 'asks', 'asks', 'asks'],
    ['fix them later', 'asks', 'asks', 'asks'],
    ['yes, right after the release', 'asks', 'asks', 'asks'],
    ['yep, for now', 'asks', 'asks', 'asks'],
    ['do it now', 'yes', 'yes', 'yes'],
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
  ],
  'thanks': [
    ['thanks', 'asks', 'asks', 'asks'],
    ['good, thanks', 'asks', 'asks', 'asks'],
    ['ok thanks', 'asks', 'asks', 'asks'],
    ['yes pls, thanks', 'yes', 'yes', 'yes'],
  ],
};

// The check in front of every write, with `message` as the owner's own and `later` said since. What Toolkit's records
// would give it is handed over; reading the message is all its own.
const check = (message, asked = null, later = []) => new AnswerCheck({ print: () => {}, yes: () => ({ spend() {} }), replies: { session: 'chat',
  asked: () => asked, drop() {}, rearm() {}, claim: () => asked, words: { since: () => later, between: () => [], whole: () => message } } });
const STATE = { repository_id: 'repository' }, FIX = { chosen: { fix: 'yes' }, parse: text => parseChange(text, { fix: true }), first: '1A', to: [], sender: {} };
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

test('red-first: a yes to a setup step asks like any other, and a change that is no yes or no is the agent\'s to read, and asks only on a condition, a time, a question or something held back', async () => {
  const step = { chosen: { value: 'yes' }, parse: text => { if (text !== 'A') throw new AnswerError(text); return { value: 'yes' }; }, first: 'A' };
  for (const [message, read] of [['yeah let\'s do it', 'yes'], ['it\'s fine now, thanks', 'asks'], ['tomorrow maybe', 'asks']]) assert.equal(await first(message, step), read, message);
  const lanes = { chosen: { liveLanes: 5 }, parse: text => parseChange(text, {}), first: 'live lanes 5' };
  const said = [['make it 5 lanes', 'yes'], ['5 lanes please', 'yes'], ['make it 5 lanes tomorrow', 'asks'], ['make it 5 lanes if the laptop copes', 'asks'], ['5 lanes?', 'asks'], ['5 lanes, but not yet', 'asks']];
  assert.deepEqual(await Promise.all(said.map(async ([message]) => [message, await first(message, lanes)])), said);
});

// The same through the real prompt check and the real commands.
test('red-first: a yes with a condition, a time or a question beside it writes nothing and asks, through the real commands', async t => {
  const { ctx, github } = repository(t);
  await run(ctx, ['setup']);
  for (const message of ['go ahead once the release is out', 'fix them tomorrow', 'fix the settings if the tests pass', 'fix them?']) {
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
  for (const [message, sent] of [['it\'s fine now, thanks'], ['all good now, thanks'], ['that\'s right'], ['good, thanks'], ['it\'s fine now, thanks', 'A']]) {
    const { out } = await send(ctx, says(ctx, message), sent || message);
    assert.deepEqual(github.writes, [], message);
    assert.match(out, STILL, message);
  }
  await answers(ctx, 'A');
  assert.equal(github.writes.length, 1, 'a plain yes settles it');
});

test('red-first: a yes in everyday words is used at once, through the real commands', async t => {
  for (const message of ['yeah let\'s do it', 'yup sounds great']) {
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

// ---- row 191: a tap ----

test('red-first: a tap on "C. Keep all on" is that answer alone; words typed into the card\'s box are not', async t => {
  for (const [picked, sent, writes] of [['C. Keep all on', 'C', 1], ['Keep all on', 'C', 1], ['C. Keep all on, and leave my GitHub settings', 'C', 0]]) {
    const { ctx, github } = await agreed(t);
    await removeChat(t, ctx, undefined, { tap: true })(picked, sent);
    const { out } = await run(ctx, ['setup']);
    assert.equal(github.writes.length, writes, picked);
    assert.equal(STILL.test(out), !writes, out);
  }
});

// ---- row 190: the order things were said in ----

test('red-first: words said before the 1A are never quoted as said after it, however late the other chat\'s command runs', async t => {
  for (const words of ['C, and wait with the settings', 'C, and leave that one as it is']) {
    const { ctx, github } = repository(t);
    await run(ctx, ['setup']);
    let context = null;
    await removeChat(t, ctx)(words, 'C', () => { context = says(ctx, '1A'); });
    const { out } = await send(ctx, context, '1A');
    assert.doesNotMatch(out, STILL, out);
    assert.equal(github.writes.length, 1, words);
  }
  // Control: the same said after the 1A is asked about.
  const { ctx, github } = repository(t);
  await run(ctx, ['setup']);
  const context = says(ctx, '1A');
  await removeChat(t, ctx)('C, and leave that one as it is', 'C');
  assert.ok((await send(ctx, context, '1A')).out.includes(quoted('1A', 'C, and leave that one as it is')));
  assert.deepEqual(github.writes, []);
});

// ---- row 192: a read that fails while the question is open ----

test('red-first: a failed read while the question is open, or after an answer that says more, says Toolkit will ask, and then it does', async t => {
  for (const asked of [true, false]) {
    const { ctx, github, load } = repository(t);
    await run(ctx, ['setup']);
    const context = says(ctx, asked ? '1A' : '1A, but leave the rulesets as they are');
    let held;
    if (asked) {
      says(ctx, 'thanks');
      assert.match((await send(ctx, context, '1A')).out, STILL);
      load.busy = true;
      held = await run(ctx, ['setup']);
    } else {
      load.busy = true;
      held = await send(ctx, context, '1A');
    }
    assert.match(held.out, /^Your answer is (?:still )?kept, not used yet: /m);
    assert.match(held.out, /^Once the read works, Toolkit asks you whether it still goes ahead, and writes nothing before you say yes\./m);
    assert.doesNotMatch(held.out, /by itself once|uses the kept answer/);
    load.busy = false;
    assert.match((await run(ctx, ['setup'])).out, STILL);
    assert.deepEqual(github.writes, []);
  }
  // Control: a plain 1A is still used by itself, and so is one the owner said yes to.
  for (const confirmed of [false, true]) {
    const { ctx, github, load } = repository(t);
    await run(ctx, ['setup']);
    if (confirmed) await send(ctx, says(ctx, '1A, but leave the rulesets as they are'), '1A');
    load.busy = true;
    assert.match((await answers(ctx, confirmed ? 'A' : '1A')).out, /^Toolkit uses it by itself once the read works/m);
    load.busy = false;
    assert.doesNotMatch((await run(ctx, ['setup'])).out, STILL);
    assert.equal(github.writes.length, 1);
  }
});

test('red-first: after a failed read Toolkit does with a kept answer what it said it would', async t => {
  // [the owner's message, the answer the agent sends, whether Toolkit asks, what is written].
  for (const [message, sent, asks, writes] of [['yes, fix the settings', '1A', true, 0], ['yes, once the release is out', '1A', true, 0], ['Yes, fix them', '1A', false, 1], ['no thanks, leave them', '1B', false, 0]]) {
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

// ---- row 193: a question stays open until it is answered ----

// Runs `work` while Toolkit cannot read its record of the owner's words.
async function unread(ctx, work) {
  const folder = path.join(userStateDirectory(ctx.registryOptions), 'governance-owner-words');
  const files = fs.readdirSync(folder).filter(name => name.startsWith('said-')).map(name => path.join(folder, name));
  for (const file of files) { fs.renameSync(file, `${file}.kept`); fs.mkdirSync(file); }
  try { return await work(); } finally { for (const file of files) { fs.rmSync(file, { recursive: true }); fs.renameSync(`${file}.kept`, file); } }
}
test('red-first: a yes that stands and was asked about waits for the owner\'s word, in this chat and in any other', async t => {
  const { ctx, github } = await agreed(t);
  const first = await unread(ctx, () => run(ctx, ['setup']));
  assert.match(first.out, /^You said yes to the GitHub settings fix, and Toolkit cannot tell whether you wrote more since\. Nothing was written\.$/m);
  assert.match(first.out, STILL);
  assert.match((await run(ctx, ['setup'])).out, STILL);
  assert.match((await run(otherChat(ctx, 'session-other'), ['setup'])).out, STILL);
  assert.deepEqual(github.writes, []);
  assert.doesNotMatch((await answers(ctx, 'A')).out, STILL);
  assert.equal(github.writes.length, 1);
});

// ---- row 186: nothing in Toolkit's own folder can be changed ----

// Locks `folder` and all in it against writes and deletes, for real; gives what unlocks it.
function lock(folder) {
  const all = fs.readdirSync(folder, { recursive: true, withFileTypes: true }).map(entry => path.join(entry.parentPath, entry.name));
  if (process.platform === 'win32') {
    const icacls = (...args) => { const done = runProbe({ file: 'icacls', args: [folder, ...args] }, { timeoutMs: 60000, maxPrograms: 4 }); assert.equal(done.status, 0, done.stderr || done.stdout); };
    icacls('/deny', '*S-1-1-0:(OI)(CI)(WD,AD,WEA,WA,DE,DC)');
    return () => icacls('/remove:d', '*S-1-1-0');
  }
  const modes = [folder, ...all].map(file => [file, fs.statSync(file).mode]);
  for (const [file, mode] of modes.toReversed()) fs.chmodSync(file, mode & 0o555);
  return () => { for (const [file, mode] of modes) fs.chmodSync(file, mode); };
}
test('red-first: where nothing in the user-state folder can be changed, a yes that stands is asked about, never used', async t => {
  const { ctx, github } = await agreed(t), folder = userStateDirectory(ctx.registryOptions);
  const unlock = lock(folder);
  try {
    assert.throws(() => fs.writeFileSync(path.join(folder, 'try'), ''), 'the folder is locked');
    says(ctx, 'cancel that', SESSION);
    const { out } = await run(ctx, ['setup']);
    assert.deepEqual(github.writes, []);
    assert.match(out, /^You said yes to the GitHub settings fix, and Toolkit cannot tell whether you wrote more since\. Nothing was written\./m);
  } finally { unlock(); }
});
