'use strict';

// PR 2205 G2 H2 and M3 to M5: one check stands in front of every write made under an owner's answer, whether the
// answer is used at once, was kept, or is a yes that still stands (toolkit-governance-later-words.cjs). After newer
// words Toolkit cannot place as that same answer it neither writes nor drops the answer: it asks once, quoting both.
// A clear no writes nothing and asks nothing. Each case goes through the real prompt check and the real setup
// command, on a fixture GitHub that records every write.

const assert = require('node:assert/strict');
const test = require('node:test');

const { answers, fixture, otherChat, QUIET, run, says } = require('./support/governance-summary-fixture.cjs');
const { askedOnce, QUESTION, repository, send, STILL } = require('./support/governance-later-words-fixture.cjs');

// ---- H2: an answer used at once ----

test('red-first: 1A said here, then 1B answered in another chat, writes nothing when this chat\'s agent sends the 1A, and asks nothing', async t => {
  const { ctx, github } = repository(t);
  await run(ctx, ['setup']);
  const context = says(ctx, '1A');
  const other = otherChat(ctx, 'session-other');
  says(ctx, 'toolkit governance', 'session-other');
  assert.match((await run(other, ['setup'])).out, QUESTION);
  assert.match((await answers(ctx, '1B', 'session-other')).out, /^GitHub settings: not changed\./m);
  const sent = await send(ctx, context, '1A');
  assert.deepEqual(github.writes, [], 'the owner said 1B last');
  assert.match(sent.out, /^You said 1A, then: "1B"\. Your newest word is no, so nothing was written\./m);
  assert.doesNotMatch(sent.out, /\?\*\*/, 'a clear no asks nothing');
});

for (const words of ['cancel that', '1B', 'stop, do not change the GitHub settings']) {
  const check = (sent, github) => {
    assert.deepEqual(github.writes, [], `the owner said "${words}" before anything was written`);
    if (words === '1B') assert.doesNotMatch(sent.out, /\?\*\*/);
    else askedOnce(sent, '1A', words);
  };
  test(`red-first: "${words}" said while the 1A is being read writes nothing, though the read works`, async t => {
    const { ctx, github, load } = repository(t);
    await run(ctx, ['setup']);
    const context = says(ctx, '1A');
    load.during = () => { load.during = null; says(ctx, words); };
    check(await send(ctx, context, '1A'), github);
  });
  test(`red-first: "${words}" said before the agent sends the 1A writes nothing`, async t => {
    const { ctx, github } = repository(t);
    await run(ctx, ['setup']);
    const context = says(ctx, '1A');
    says(ctx, words);
    check(await send(ctx, context, '1A'), github);
  });
}

test('a yes said after a no is asked about, never called a no', async t => {
  const { ctx, github } = repository(t);
  await run(ctx, ['setup']);
  const context = says(ctx, '1A');
  says(ctx, '1B');
  says(ctx, 'yes');
  const sent = await send(ctx, context, '1A');
  assert.deepEqual(github.writes, []);
  assert.ok(sent.out.includes('You said 1A, then: "1B" and "yes". Nothing was written.'), sent.out);
  assert.match(sent.out, STILL);
});

test('red-first: a 1A sent 20 minutes later asks first where the owner said "cancel that" in between', async t => {
  const { ctx, github } = repository(t);
  await run(ctx, ['setup']);
  const context = says(ctx, '1A');
  says(ctx, 'cancel that');
  says(ctx, 'carry on with the build');
  const real = Date.now;
  t.mock.method(Date, 'now', () => real() + 20 * 60 * 1000);
  const sent = await send(ctx, context, '1A');
  assert.deepEqual(github.writes, []);
  assert.ok(sent.out.includes('You said 1A, then: "cancel that" and "carry on with the build".'), 'the words that may take it back are never left out');
});

test('red-first: words said during the write\'s own reads, after every earlier check, stop the first write', async t => {
  const { ctx, github, load } = repository(t);
  await run(ctx, ['setup']);
  const context = says(ctx, '1A');
  let reads = 0;
  // The summary reads GitHub once; the second read is the fix's own.
  load.during = () => { reads += 1; if (reads === 2) says(ctx, 'cancel that'); };
  const sent = await send(ctx, context, '1A');
  assert.ok(reads >= 2);
  assert.deepEqual(github.writes, []);
  askedOnce(sent, '1A', 'cancel that');
  // Nothing of it is left to be used by itself either.
  load.during = null;
  askedOnce(await run(ctx, ['setup']), '1A', 'cancel that');
  assert.deepEqual(github.writes, []);
});

test('the same answer said again, and what the app or another session wrote, ask nothing: the 1A is used', async t => {
  const { ctx, github } = repository(t);
  await run(ctx, ['setup']);
  const context = says(ctx, '1A');
  for (const words of ['1A', 'yes', 'fix the settings', 'toolkit governance', '<task-notification>\n<status>completed</status>\n</task-notification>']) says(ctx, words);
  assert.doesNotMatch(context, /Still go ahead/);
  const sent = await run(ctx, ['setup', '--answers', '1A', '--ticket', 'f'.repeat(32)]);
  assert.notEqual(sent.code, 0, 'toolkit governance typed again ended that ticket');
  await run(ctx, ['setup']);
  const next = says(ctx, '1A');
  says(ctx, 'yes');
  says(ctx, 'fix the settings');
  await send(ctx, next, '1A');
  assert.equal(github.writes.length, 1);
});

test('red-first: the same check stands in front of the programme file update and the auto-merge switch', async t => {
  for (const answer of ['1A', 'task auto-merge on']) {
    const ctx = fixture(t, { quiet: true, minToolkit: '0.1.0' });
    const made = [];
    const pull = { number: 12, url: 'https://github.com/toolkit-test-fixture/card/pull/12' };
    ctx.cli = { ...QUIET, switchTransport: { openProgrammeUpdate: () => null, openRefresh: () => null,
      publishProgrammeUpdate: () => { made.push('update'); return pull; }, publishSwitch: () => { made.push('switch'); return pull; } } };
    await run(ctx, ['setup']);
    const context = says(ctx, answer);
    says(ctx, 'hold on');
    askedOnce(await send(ctx, context, answer), answer, 'hold on');
    assert.deepEqual(made, [], answer);
    await answers(ctx, 'A');
    assert.equal(made.length, 1, answer);
  }
});

test('red-first: an answer typed in the owner\'s own terminal is not used after a newer word said in a chat', async t => {
  const { ctx, github, load } = repository(t);
  await run(ctx, ['setup']);
  const typed = ['1A'];
  let reads = 0;
  load.during = () => { reads += 1; if (reads === 2) says(ctx, 'cancel that'); };
  const terminal = await run({ ...ctx, cli: { ...ctx.cli, environment: {} } }, ['setup'], { interactive: true, answers: typed });
  assert.deepEqual(github.writes, []);
  assert.match(terminal.out, /^You said 1A, then: "cancel that"\. Nothing was written\. To go ahead, type your answer again\.$/m);
});
