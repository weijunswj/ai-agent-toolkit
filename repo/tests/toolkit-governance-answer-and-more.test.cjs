'use strict';

// One message of the owner's that is an answer and says something more (#1546; PR 2218 G2 H1, L1 and L2). The agent sends
// the answer alone, as Toolkit tells it to; what else the message says still counts, for that answer and for every other one
// (toolkit-governance-words.cjs keptOn, toolkit-governance-later-words.cjs saysMore). Real prompt check, real commands, a
// fixture GitHub that records every write. The same for remove toolkit's own turn-offs and for migrate is in
// toolkit-governance-turn-off-taken-back.test.cjs and toolkit-governance-migrate-newer-words.test.cjs.

const assert = require('node:assert/strict');
const test = require('node:test');

const { answers, run, says, SLUG } = require('./support/governance-summary-fixture.cjs');
const { agreed, askedOnce, removeChat, repository, send, STILL } = require('./support/governance-later-words-fixture.cjs');

const ONE = 'example-owner/one';
test('red-first: a Keep all on that also says no to the settings is asked about before they are written', async t => {
  const { ctx, github, again } = await agreed(t);
  for (const [message, sent, names] of [
    ['C, and do not touch my GitHub settings either', 'C'],
    ['keep all on, and cancel the settings fix I agreed to', 'C'],
    ['C. And stop changing the branch rules please', 'C'],
    // Nothing here names governance: in that chat it is about each repository kept on.
    ['leave that repository of mine as it is now, so C', 'C'],
    [`B ${ONE}, and leave the GitHub settings of the other one as they are`, `B ${ONE}`, [SLUG, ONE]],
  ]) {
    await removeChat(t, ctx, names)(message, sent);
    const after = await run(ctx, ['setup']);
    assert.deepEqual(github.writes, [], message);
    assert.match(after.out, STILL, message);
    assert.equal(after.out.split(message.slice(0, 40)).length, 2, `quoted once, as typed: ${after.out}`);
    // A no to that ends the yes, so they say it again for the next message.
    await answers(ctx, 'B');
    says(ctx, 'toolkit governance');
    await run(ctx, ['setup']);
    await again();
  }
  await removeChat(t, ctx)('C, and wait with the settings', 'C');
  await run(ctx, ['setup']);
  await answers(ctx, 'A');
  assert.equal(github.writes.length, 1, 'the owner\'s word settles it');
});

test('red-first: the same for a 1A not sent yet, and for a no to Still go ahead? about the turn-off', async t => {
  const { ctx, github } = repository(t);
  await run(ctx, ['setup']);
  const context = says(ctx, '1A'), message = 'C, and do not touch my GitHub settings either';
  await removeChat(t, ctx)(message, 'C');
  askedOnce(await send(ctx, context, '1A'), '1A', message);
  assert.deepEqual(github.writes, []);

  const standing = await agreed(t), chat = removeChat(t, standing.ctx);
  assert.match(await chat('A', 'A', 'thanks'), STILL);
  assert.match(await chat('B, and cancel the settings fix too', 'B'), /^Not done: nothing was written\.$/m);
  assert.match((await run(standing.ctx, ['setup'])).out, STILL);
  assert.deepEqual(standing.github.writes, []);
});

test('red-first: a Keep all on whose message cannot be read back is asked about', async t => {
  const { ctx, github } = await agreed(t), chat = removeChat(t, ctx, [SLUG], { recorded: false });
  await chat('C');
  const { out } = await run(ctx, ['setup']);
  assert.deepEqual(github.writes, []);
  assert.ok(out.includes('then: a message Toolkit could not read back.'), out);
  assert.match(out, STILL);
});

test('an app that gives no pointer to its messages: a plain Keep all on ends nothing, and one with more words is asked about', async t => {
  for (const [message, writes] of [['C', 1], ['C, and leave my other repository alone', 0]]) {
    const { ctx, github } = await agreed(t);
    await removeChat(t, ctx, [SLUG], { pointer: false })(message, 'C');
    const { out } = await run(ctx, ['setup']);
    assert.equal(github.writes.length, writes, message);
    assert.equal(STILL.test(out), !writes, out);
  }
});

// ---- the answer's own message says more than the answer the agent sends ----

test('red-first: a 1A or a yes with more words around it is asked about once, quoted whole, before anything is written', async t => {
  const { ctx, github } = repository(t);
  await run(ctx, ['setup']);
  for (const message of ['1A, but leave the rulesets as they are', 'do not touch the rulesets, otherwise 1A', 'A, but not the merge settings', 'not the merge settings. a', 'yes, only not today', 'wait, yes? not sure']) {
    const { out } = await send(ctx, says(ctx, message), '1A');
    assert.deepEqual(github.writes, [], message);
    assert.ok(out.includes(`You said "${message}". Nothing was written.`), out);
    assert.match(out, STILL);
    await answers(ctx, 'B');
  }
  await send(ctx, says(ctx, '1A, but leave the rulesets as they are'), '1A');
  await answers(ctx, 'A');
  assert.equal(github.writes.length, 1, 'a plain yes settles it');
});

test('red-first: a yes to Still go ahead? with more words around it asks again, for an answer in hand and for a yes that stands', async t => {
  for (const standing of [false, true]) {
    const { ctx, github } = standing ? await agreed(t) : repository(t);
    if (standing) { says(ctx, 'thanks'); await run(ctx, ['setup']); } else {
      await run(ctx, ['setup']);
      const context = says(ctx, '1A');
      says(ctx, 'thanks');
      await send(ctx, context, '1A');
    }
    for (const message of ['A, but not the merge settings', 'leave the rulesets, otherwise yes']) {
      const { out } = await send(ctx, says(ctx, message), 'A');
      assert.deepEqual(github.writes, [], message);
      assert.match(out, STILL, message);
    }
    await answers(ctx, 'A');
    assert.equal(github.writes.length, 1);
  }
});

test('control: a plain answer, politely put or in words of its own, is used at once', async t => {
  for (const message of ['Yes please', 'ok, 1A, go ahead', 'that is fine by me, repair them']) {
    const { ctx, github } = repository(t);
    await run(ctx, ['setup']);
    const { out } = await send(ctx, says(ctx, message), '1A');
    assert.equal(github.writes.length, 1, message);
    assert.doesNotMatch(out, STILL, message);
  }
});

// ---- the two Lows ----

test('red-first: a no to Still go ahead? about a yes that stands ends it, also where the agent only runs setup again', async t => {
  const { ctx, github } = await agreed(t);
  says(ctx, 'cancel that');
  assert.match((await run(ctx, ['setup'])).out, STILL);
  says(ctx, 'B');
  const { out } = await run(ctx, ['setup']);
  assert.doesNotMatch(out, STILL);
  assert.match(out, /Your newest word is no, so nothing was written\./);
  assert.deepEqual(github.writes, []);
});

test('red-first: a Keep all on between Still go ahead? about the settings and the owner\'s A does not ask again', async t => {
  for (const standing of [false, true]) {
    const { ctx, github } = standing ? await agreed(t) : repository(t);
    if (standing) { says(ctx, 'thanks'); await run(ctx, ['setup']); } else {
      await run(ctx, ['setup']);
      const context = says(ctx, '1A');
      says(ctx, 'thanks');
      assert.match((await send(ctx, context, '1A')).out, STILL);
    }
    await removeChat(t, ctx)('C');
    const { out } = await answers(ctx, 'A');
    assert.doesNotMatch(out, STILL);
    assert.equal(github.writes.length, 1);
  }
});
