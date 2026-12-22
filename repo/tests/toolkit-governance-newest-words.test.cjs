'use strict';

// PR 2205 G2 H1: the owner's 1A was kept because a read ran out of time, and was used, writing a ruleset, after they
// had said 1B or "cancel that". What the owner said since is checked first (toolkit-governance-later-words.cjs), by every route:
// the same chat, another chat, plain words, words said while the answer is still being read, and their own terminal.
// Each goes through the real prompt check and the real command, on a fixture GitHub that records every write.

const assert = require('node:assert/strict');
const path = require('node:path');
const test = require('node:test');

const gate = require(path.join(__dirname, '..', 'scripts', 'toolkit-governance-gate.cjs'));
const protection = require(path.join(__dirname, '..', 'scripts', 'toolkit-governance-protection.cjs'));
const { answers, fakeGitHub, governedSince, otherChat, run, says, SESSION } = require('./support/governance-summary-fixture.cjs');

const timedOut = () => ({ status: null, signal: 'SIGTERM', stdout: '', stderr: '', error: Object.assign(new Error('spawnSync gh ETIMEDOUT'), { code: 'ETIMEDOUT' }) });
const USED = /so your earlier answer is used:$/m;
const NO = /^You said 1A, then: "[^\n]+"\. Your newest word is no, so nothing was written\.$/m;
// Asked once, quoting both, in place of the whole table.
const asked = (out, words) => {
  assert.ok(out.includes(`You said 1A, then: ${words}. Nothing was written.`), out);
  assert.match(out, /^1\. \*\*Question: Still go ahead\?\*\*$/m);
  assert.doesNotMatch(out, QUESTION);
};
const QUESTION = /\*\*Question: Fix the drifted GitHub settings\?\*\*/;

// A governed repository with a settings fix to ask about. `busy` makes every protection read run out of time, and
// `during` runs inside one.
function repository(t) {
  const ctx = governedSince(t);
  const github = fakeGitHub(ctx);
  const answering = ctx.cli.protectionReader;
  const load = { busy: false, during: null };
  ctx.cli = { ...ctx.cli, protectionReader: slug => {
    load.during?.();
    return load.busy ? protection.ghProtectionReader(slug, { spawn: timedOut }) : answering(slug);
  } };
  return { ctx, github, load };
}
// The owner's 1A, kept because the read ran out of time.
async function kept({ ctx, load }) {
  load.busy = false;
  await run(ctx, ['setup']);
  load.busy = true;
  assert.match((await answers(ctx, '1A')).out, /^Your answer is kept/m);
}

test('red-first: 1B after toolkit governance typed in the same chat, while reads still run out of time, takes the place of the kept 1A', async t => {
  const repo = repository(t);
  await kept(repo);
  says(repo.ctx, 'toolkit governance');
  assert.match((await run(repo.ctx, ['setup'])).out, /^Your answer is still kept/m);
  const no = await answers(repo.ctx, '1B');
  assert.ok(no.ticket, 'the question is open for the new answer the lines offer');
  repo.load.busy = false;
  await run(repo.ctx, ['setup']);
  assert.deepEqual(repo.github.writes, [], 'the owner said 1B last');
});

test('red-first: 1B answered in another chat ends the 1A kept in this one, and nothing is asked', async t => {
  const repo = repository(t);
  await kept(repo);
  repo.load.busy = false;
  const other = otherChat(repo.ctx, 'session-other');
  says(repo.ctx, 'toolkit governance', 'session-other');
  assert.match((await run(other, ['setup'])).out, QUESTION);
  assert.match((await answers(repo.ctx, '1B', 'session-other')).out, /^GitHub settings: not changed\./m);
  const after = await run(repo.ctx, ['setup']);
  assert.match(after.out, NO);
  assert.doesNotMatch(after.out, /\?\*\*/);
  assert.match((await run(repo.ctx, ['setup'])).out, /^\| 1\.5 |1 waiting for you/m, 'the fix is offered as before at the next showing');
  assert.deepEqual(repo.github.writes, []);
});

test('red-first: plain words after the kept answer are asked about first, also once its one ticket went to another message', async t => {
  const repo = repository(t);
  for (const words of ['cancel that', 'hmm, let me think about the first one']) {
    await kept(repo);
    says(repo.ctx, 'carry on with the build');
    assert.doesNotMatch(says(repo.ctx, words), /--ticket/);
    repo.load.busy = false;
    asked((await run(repo.ctx, ['setup'])).out, `"carry on with the build" and "${words}"`);
    assert.deepEqual(repo.github.writes, [], words);
  }
});

test('red-first: words that name the question count from a chat that was never shown it; other work there does not', async t => {
  const repo = repository(t);
  otherChat(repo.ctx, 'session-elsewhere');
  await kept(repo);
  says(repo.ctx, 'leave the GitHub settings alone after all', 'session-elsewhere');
  repo.load.busy = false;
  asked((await run(repo.ctx, ['setup'])).out, '"leave the GitHub settings alone after all"');
  assert.deepEqual(repo.github.writes, []);
  await kept(repo);
  says(repo.ctx, 'run the tests and do not push', 'session-elsewhere');
  repo.load.busy = false;
  assert.match((await run(repo.ctx, ['setup'])).out, USED, 'the answer is still their newest word on it');
  assert.equal(repo.github.writes.length, 1);
});

test('red-first: words said while the answer is still being read count as newer than it', async t => {
  const repo = repository(t);
  await run(repo.ctx, ['setup']);
  repo.load.busy = true;
  repo.load.during = () => { repo.load.during = null; says(repo.ctx, 'cancel that'); };
  await answers(repo.ctx, '1A');
  repo.load.busy = false;
  asked((await run(repo.ctx, ['setup'])).out, '"cancel that"');
  assert.deepEqual(repo.github.writes, []);
});

test('red-first: an answer typed in the owner\'s own terminal ends the one kept in a chat', async t => {
  const repo = repository(t);
  await kept(repo);
  repo.load.busy = false;
  const terminal = await run({ ...repo.ctx, cli: { ...repo.ctx.cli, environment: {} } }, ['setup'], { interactive: true, answers: ['1B'] });
  assert.match(terminal.out, /^GitHub settings: not changed\./m);
  assert.match((await run(repo.ctx, ['setup'])).out, NO);
  assert.deepEqual(repo.github.writes, []);
});

test('red-first: a tap on a question card in another chat ends the kept answer', async t => {
  const repo = repository(t);
  await kept(repo);
  repo.load.busy = false;
  const other = otherChat(repo.ctx, 'session-other');
  says(repo.ctx, 'toolkit governance', 'session-other');
  await run(other, ['setup']);
  const card = 'Fix the drifted GitHub settings?';
  new gate.PromptHold({ registryOptions: repo.ctx.registryOptions, environment: {} }).carded({ cwd: repo.ctx.repo, sessionId: 'session-other',
    toolResponse: { questions: [{ question: card, header: 'Settings', options: [{ label: 'A. Yes' }, { label: 'B. No' }] }], answers: { [card]: 'B. No' } } });
  assert.match((await run(repo.ctx, ['setup'])).out, NO);
  assert.deepEqual(repo.github.writes, []);
});

test('red-first: the background setup --wait, and a chat cleared since, do not use an answer the owner took back', async t => {
  const repo = repository(t);
  await kept(repo);
  const clock = { now: () => 0, sleep: async () => { repo.load.busy = false; } };
  // Said while the background run waits: the agent need not send it on.
  says(repo.ctx, 'cancel that');
  const waited = await run({ ...repo.ctx, cli: { ...repo.ctx.cli, waitClock: clock } }, ['setup', '--wait']);
  asked(waited.out, '"cancel that"');
  await kept(repo);
  new gate.SessionEpochs({ registryOptions: repo.ctx.registryOptions }).start(SESSION, 'clear');
  says(repo.ctx, 'cancel that');
  repo.load.busy = false;
  assert.doesNotMatch((await run(repo.ctx, ['setup'])).out, USED);
  assert.deepEqual(repo.github.writes, []);
});

test('the kept answer is used where the app or another session wrote, and the table was only asked for', async t => {
  const repo = repository(t);
  await kept(repo);
  says(repo.ctx, '<task-notification>\n<status>completed</status>\n</task-notification>');
  says(repo.ctx, 'toolkit governance');
  repo.load.busy = false;
  assert.match((await run(repo.ctx, ['setup'])).out, USED);
  assert.equal(repo.github.writes.length, 1);
});
