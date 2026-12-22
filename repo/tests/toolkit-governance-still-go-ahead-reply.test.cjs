'use strict';

// The owner's reply to "Still go ahead?" (toolkit-governance-later-words.cjs; PR 2205 G2 H2), and how their words are
// quoted in it. Each case goes through the real prompt check and the real setup command, on a fixture GitHub that records
// every write.

const assert = require('node:assert/strict');
const path = require('node:path');
const test = require('node:test');

const gate = require(path.join(__dirname, '..', 'scripts', 'toolkit-governance-gate.cjs'));
const { answers, askAgain, otherChat, run, says, SESSION } = require('./support/governance-summary-fixture.cjs');
const { askedOnce, quoted, repository, send, STILL } = require('./support/governance-later-words-fixture.cjs');

test('red-first: A to that one question uses the answer, with no other word needed; B writes nothing; words after the A ask again', async t => {
  for (const [reply, writes] of [['A', 1], ['yes', 1], ['B', 0]]) {
    const { ctx, github } = repository(t);
    await run(ctx, ['setup']);
    const context = says(ctx, '1A');
    says(ctx, 'thanks');
    askedOnce(await send(ctx, context, '1A'), '1A', 'thanks');
    const done = await answers(ctx, reply);
    assert.ok(done.ticket, 'the question takes the owner\'s reply');
    assert.equal(github.writes.length, writes, reply);
    if (!writes) assert.match(done.out, /^Not done: nothing was written\./m);
    assert.doesNotMatch(done.out, STILL, reply);
  }
  const { ctx, github } = repository(t);
  await run(ctx, ['setup']);
  const context = says(ctx, '1A');
  says(ctx, 'thanks');
  await send(ctx, context, '1A');
  const again = says(ctx, 'A');
  says(ctx, 'wait, not yet');
  askedOnce(await send(ctx, again, 'A'), '1A', 'wait, not yet');
  assert.deepEqual(github.writes, []);
});

test('red-first: a tap on that question, and a longer yes the agent sends as A, are read by their ticket and never asked about again; words in another chat before the yes are', async t => {
  const { ctx, github } = repository(t);
  const ask = async () => {
    github.own = null;
    askAgain(ctx);
    await run(ctx, ['setup']);
    const context = says(ctx, '1A');
    says(ctx, 'thanks');
    askedOnce(await send(ctx, context, '1A'), '1A', 'thanks');
  };
  await ask();
  const tapped = new gate.PromptHold({ registryOptions: ctx.registryOptions, environment: {} }).carded({ cwd: ctx.repo, sessionId: SESSION, toolResponse: { answers: { 'Still go ahead?': 'A. Yes' } } });
  await send(ctx, tapped.context, 'A');
  assert.equal(github.writes.length, 1, 'the tap');
  await ask();
  await send(ctx, says(ctx, 'sure, do it and then carry on with the build'), 'A');
  assert.equal(github.writes.length, 2, 'the longer yes');
  await ask();
  otherChat(ctx, 'session-other');
  says(ctx, 'leave the GitHub settings alone', 'session-other');
  const doubted = await send(ctx, says(ctx, 'A'), 'A');
  assert.match(doubted.out, STILL);
  assert.match(doubted.out, /"thanks" and "leave the GitHub settings alone"/);
  assert.equal(github.writes.length, 2);
});

test('words that cannot be read back from the transcript write nothing and are asked about; a plain 1B is known without it', async t => {
  const { ctx, github } = repository(t);
  await run(ctx, ['setup']);
  let context = says(ctx, '1A');
  says(ctx, 'never mind the settings', SESSION, { recorded: false });
  const sent = await send(ctx, context, '1A');
  assert.ok(sent.out.includes('You said 1A, then: a message Toolkit could not read back. Nothing was written.'), sent.out);
  assert.match(sent.out, STILL);
  askAgain(ctx);
  await run(ctx, ['setup']);
  context = says(ctx, '1A');
  says(ctx, '1B', SESSION, { recorded: false });
  assert.match((await send(ctx, context, '1A')).out, /Your newest word is no, so nothing was written\./);
  assert.deepEqual(github.writes, []);
});

test('a message quoted back is short, on one line, and shows no long token', async t => {
  const { ctx } = repository(t);
  await run(ctx, ['setup']);
  const context = says(ctx, '1A');
  says(ctx, `look at **this** ${'k'.repeat(40)}\nand then ${'word '.repeat(60)}`);
  const sent = await send(ctx, context, '1A');
  const line = sent.out.split('\n').find(entry => entry.startsWith('You said 1A'));
  assert.match(line, /"look at \\\*\\\*this\\\*\\\* \[\.\.\.\] and then word/);
  assert.doesNotMatch(sent.out, /k{24}/);
  assert.ok(line.length < 220, line);
});
