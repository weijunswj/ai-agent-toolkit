'use strict';

// The check in front of every governance write (toolkit-governance-later-words.cjs), for a yes that still stands and
// a kept answer (PR 2205 G2 M3 to M5). Each case goes through the real prompt check and the real setup command, on a
// fixture GitHub that records every write.

const assert = require('node:assert/strict');
const test = require('node:test');

const { answers, askAgain, otherChat, run, says } = require('./support/governance-summary-fixture.cjs');
const { askedOnce, QUESTION, repository } = require('./support/governance-later-words-fixture.cjs');

// ---- M3: a yes that stands ----

test('red-first: a yes that stands writes nothing after a plain withdrawal, in any words: Toolkit asks once, quoting both', async t => {
  for (const words of ['option B', 'forget it', 'keep the settings as they are']) {
    const { ctx, load } = repository(t, { refuse: true });
    await run(ctx, ['setup']);
    await answers(ctx, '1A');
    assert.equal(load.tries, 1);
    says(ctx, words);
    load.refuse = false;
    askedOnce(await run(ctx, ['setup']), 'yes to the GitHub settings fix', words);
    assert.equal(load.tries, 1, words);
  }
});

test('red-first: A lets the yes that stands go on, B ends it', async t => {
  const { ctx, load, github } = repository(t, { refuse: true });
  await run(ctx, ['setup']);
  await answers(ctx, '1A');
  says(ctx, 'forget it');
  await run(ctx, ['setup']);
  assert.match((await answers(ctx, 'B')).out, /^Not done: nothing was written\./m);
  askAgain(ctx);
  assert.match((await run(ctx, ['setup'])).out, QUESTION, 'the yes is gone, so the fix is a new question');
  assert.equal(load.tries, 1);
  await answers(ctx, '1A');
  says(ctx, 'go back to the build');
  load.refuse = false;
  await run(ctx, ['setup']);
  assert.match((await answers(ctx, 'A')).out, /^GitHub settings: your earlier yes to this same fix stands/m);
  assert.equal(github.writes.length, 1);
});

// ---- M4: the one line ----

test('red-first: words under the one waiting line in another chat count for the kept 1A of the first', async t => {
  for (const words of ['no, cancel that', '1B', 'leave it as it is']) {
    const { ctx, github, load } = repository(t);
    await run(ctx, ['setup']);
    load.busy = true;
    assert.match((await answers(ctx, '1A')).out, /^Your answer is kept/m);
    load.busy = false;
    const other = await run(otherChat(ctx, 'session-other'), ['setup']);
    assert.match(other.out, /1 waiting for you/);
    assert.doesNotMatch(other.out, /^\| 1\.5 /m, 'one line only');
    says(ctx, words, 'session-other');
    const after = await run(ctx, ['setup']);
    assert.deepEqual(github.writes, [], words);
    if (words === '1B') assert.match(after.out, /Your newest word is no, so nothing was written\./);
    else askedOnce(after, '1A', words);
  }
});

// ---- M5: ordinary words ----

test('red-first: an ordinary "thanks" after a kept 1A costs one short question, and the 1A is not typed again', async t => {
  const { ctx, github, load } = repository(t);
  await run(ctx, ['setup']);
  load.busy = true;
  await answers(ctx, '1A');
  says(ctx, 'thanks, carry on with the build');
  load.busy = false;
  askedOnce(await run(ctx, ['setup']), '1A', 'thanks, carry on with the build');
  assert.deepEqual(github.writes, []);
  const done = await answers(ctx, 'yes');
  assert.equal(github.writes.length, 1);
  assert.doesNotMatch(done.out, QUESTION);
});

test('red-first: ordinary work after a yes that stands costs one short question, not the whole question again', async t => {
  for (const words of ['why did the test not run?', "don't forget the changelog"]) {
    const { ctx, load, github } = repository(t, { refuse: true });
    await run(ctx, ['setup']);
    await answers(ctx, '1A');
    says(ctx, words);
    load.refuse = false;
    askedOnce(await run(ctx, ['setup']), 'yes to the GitHub settings fix', words);
    await answers(ctx, 'A');
    assert.equal(github.writes.length, 1, words);
  }
});
