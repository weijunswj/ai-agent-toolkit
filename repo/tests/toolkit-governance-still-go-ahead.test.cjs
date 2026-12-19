'use strict';

// PR 2205 G2 H2 and M3 to M5: one check stands in front of every write made under an owner's answer, whether the
// answer is used at once, was kept, or is a yes that still stands (toolkit-governance-later-words.cjs). After newer
// words Toolkit cannot place as that same answer it neither writes nor drops the answer: it asks once, quoting both.
// A clear no writes nothing and asks nothing. Each case goes through the real prompt check and the real setup
// command, on a fixture GitHub that records every write.

const assert = require('node:assert/strict');
const path = require('node:path');
const test = require('node:test');

const gate = require(path.join(__dirname, '..', 'scripts', 'toolkit-governance-gate.cjs'));
const protection = require(path.join(__dirname, '..', 'scripts', 'toolkit-governance-protection.cjs'));
const { agentsLast, answers, askAgain, fakeGitHub, fixture, governedSince, inChat, otherChat, QUIET, run, says, SESSION } = require('./support/governance-summary-fixture.cjs');

const QUESTION = /\*\*Question: Fix the drifted GitHub settings\?\*\*/;
const STILL = /^1\. \*\*Question: Still go ahead\?\*\*$/gm;
const timedOut = () => ({ status: null, signal: 'SIGTERM', stdout: '', stderr: '', error: Object.assign(new Error('spawnSync gh ETIMEDOUT'), { code: 'ETIMEDOUT' }) });
const quoted = (first, then) => `You said ${first}, then: "${then}".`;

// A governed repository with a settings fix to ask about. `during` runs inside a protection read, and `busy` makes
// every one run out of time. `refuse` makes GitHub refuse the write, so the owner's yes still stands after it.
function repository(t, { refuse = false } = {}) {
  const ctx = governedSince(t);
  const github = fakeGitHub(ctx);
  const { protectionReader: read, protectionWriter: write } = ctx.cli;
  const load = { during: null, busy: false, refuse, tries: 0 };
  ctx.cli = { ...ctx.cli,
    protectionReader: slug => { load.during?.(); return load.busy ? protection.ghProtectionReader(slug, { spawn: timedOut }) : read(slug); },
    protectionWriter: (...args) => { load.tries += 1; return load.refuse ? { ok: false, reason: 'server-error' } : write(...args); } };
  return { ctx, github, load };
}
// The agent sends `answer` with the ticket the owner's message came with.
const send = (ctx, context, answer, session = SESSION) => run(inChat(ctx, session), ['setup', '--answers', `${/--answers "([^:"]+): ANSWER"/.exec(context)[1]}: ${answer}`, '--ticket', /--ticket ([0-9a-f]{32})/.exec(context)[1]]);
// Asked once, quoting both, with one Agents line.
function askedOnce(result, first, then) {
  assert.equal(result.out.match(STILL)?.length, 1, result.out);
  assert.ok(result.out.includes(quoted(first, then)), result.out);
  assert.doesNotMatch(result.out, QUESTION, 'never the whole table again');
  assert.equal(result.out.match(/^Agents: /gm).length, 1);
  agentsLast(result.out);
}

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
