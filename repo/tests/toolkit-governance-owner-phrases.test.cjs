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
const { parseChange } = require('../scripts/toolkit-governance-summary.cjs');
const { userStateDirectory } = require('../scripts/toolkit-user-state.cjs');
const { answers, otherChat, run, says, SESSION } = require('./support/governance-summary-fixture.cjs');
const { agreed, quoted, removeChat, repository, send, STILL } = require('./support/governance-later-words-fixture.cjs');
const { runProbe } = require('./support/probe-runner.cjs');

const CURLY = '\u2019';

// ---- the phrases: rows 187 and 188 ----

// [the owner's message, as the answer to "Fix the drifted GitHub settings?" (the agent sends 1A), as the reply to "Still
// go ahead?" (the agent sends A, or B where it is a no)]. 'yes' writes and asks nothing, 'asks' writes nothing and asks,
// 'no' writes nothing and ends it.
const PHRASES = [
  // A clear yes, with words that change nothing.
  ['Yes, fix them', 'yes', 'yes'],
  ['yes do it', 'yes', 'yes'],
  ['Yes, still go ahead', 'yes', 'yes'],
  ['yep, looks good to me', 'yes', 'yes'],
  ['yep and go ahead', 'yes', 'yes'],
  ['yep and', 'asks', 'asks'],
  ['yes pls', 'yes', 'yes'],
  ['option A', 'yes', 'yes'],
  ['1) A', 'yes', 'yes'],
  ['A (yes)', 'yes', 'yes'],
  ['1A looks good', 'yes', 'yes'],
  [`Yes, that${CURLY}s fine - go ahead with it`, 'yes', 'yes'],
  ['yes, fix the settings', 'yes', 'yes'],
  // Something held back, put off or left out, also with no answer letter and no plain apostrophe.
  [`fix the settings, don${CURLY}t touch the rulesets`, 'asks', 'asks'],
  ['fix the settings, dont touch the rulesets', 'asks', 'asks'],
  ['yep, rulesets stay as they are', 'asks', 'asks'],
  ['fix them, the rulesets are mine', 'asks', 'asks'],
  ['fix them later', 'asks', 'asks'],
  ['yes, apart from the merge settings', 'asks', 'asks'],
  ['yes, right after the release', 'asks', 'asks'],
  ['yes, I will do it', 'asks', 'asks'],
  ['yes, update the programme file', 'asks', 'asks'],
  // A yes and a no in one, or a question.
  ['no, go ahead', 'asks', 'asks'],
  ['yes, B', 'asks', 'asks'],
  ['yes?', 'asks', 'asks'],
  ['of course not', 'asks', 'asks'],
];
// [the reply to "Still go ahead?" alone]
const NOES = ['no thanks', 'B please', 'No.', 'B. No'];

// The check in front of every write, with `message` as the owner's own and `later` said since. What Toolkit's records
// would give it is handed over; reading the message is all its own.
const check = (message, asked = null, later = []) => new AnswerCheck({ print: () => {}, yes: () => ({ spend() {} }), replies: { session: 'chat',
  asked: () => asked, drop() {}, rearm() {}, claim: () => asked, words: { since: () => later, between: () => [], whole: () => message } } });
const STATE = { repository_id: 'repository' }, FIX = { chosen: { fix: 'yes' }, parse: text => parseChange(text, { fix: true }), first: '1A', to: [], sender: {} };
const first = async message => ((await check(message).under(STATE, FIX, () => 'written')).result ? 'yes' : 'asks');
const reply = (message, sent) => {
  const { entry } = check(message, { question: 'still', answer: '1A', kind: 'settings', about: 'settings' }).replied(STATE, { sender: {} }, sent);
  return entry === false ? 'no' : entry ? 'yes' : 'asks';
};

test('red-first: each phrase in the table is read as listed, as an answer and as the reply to "Still go ahead?"', async () => {
  const read = [];
  for (const [message, , still] of [...PHRASES, ...NOES.map(no => [no, 'asks', 'no'])]) read.push([message, await first(message), reply(message, still === 'no' ? 'B' : 'A')]);
  assert.deepEqual(read, [...PHRASES, ...NOES.map(no => [no, 'asks', 'no'])]);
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
