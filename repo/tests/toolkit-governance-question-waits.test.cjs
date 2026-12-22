'use strict';

// "Still go ahead?" waits for the owner: putting it is never its answer (#1546; PR 2218 G2 H2). After an answer with more
// words beside it was asked about, whatever runs next without the owner's reply writes nothing and asks again. Real prompt
// check, real commands, a fixture GitHub that records every write.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const gate = require(path.join(__dirname, '..', 'scripts', 'toolkit-governance-gate.cjs'));
const { answers, run, says, SESSION: CHAT, SLUG } = require('./support/governance-summary-fixture.cjs');
const { removeChat, repository, send, STILL } = require('./support/governance-later-words-fixture.cjs');
const { SESSION, cli, governed, inChat, world } = require('./support/governance-turn-off-fixture.cjs');

const MORE = '1A, but leave the rulesets as they are';
// The owner's `message`, sent on as 1A, has just been asked about.
async function askedAbout(t, message = MORE) {
  const all = repository(t);
  await run(all.ctx, ['setup']);
  const { out } = await send(all.ctx, says(all.ctx, message), '1A');
  assert.match(out, STILL);
  assert.deepEqual(all.github.writes, []);
  return { ...all, out };
}
async function asksAgain({ ctx, github }) {
  const { out } = await run(ctx, ['setup']);
  assert.deepEqual(github.writes, [], 'the owner has not replied');
  assert.match(out, STILL);
  return out;
}

for (const message of [MORE, 'fix the settings but leave the rulesets', 'wait, yes? sounds right']) {
  test(`red-first: setup run again with no reply asks again: "${message}"`, async t => {
    const all = await askedAbout(t, message);
    assert.ok((await asksAgain(all)).includes(`You said "${message}". Nothing was written.`));
  });
}

test('red-first: the same where the owner types toolkit governance to see the question again, and their yes then counts', async t => {
  const all = await askedAbout(t);
  says(all.ctx, 'toolkit governance');
  await asksAgain(all);
  await answers(all.ctx, 'A');
  assert.equal(all.github.writes.length, 1);
});

test('red-first: the same where the prompt check was stopped on the owner\'s B and the agent does what its line says', async t => {
  const all = await askedAbout(t);
  assert.match(all.out, /If their reply comes with no Toolkit line[^\n]* setup/);
  await asksAgain(all);
});

for (const command of ['setup', 'off']) {
  test(`red-first: ${command} run again with no reply takes nothing off after "A, but keep the rulesets on" on the turn-off card`, async t => {
    const ctx = governed(t), github = world();
    new gate.SessionEpochs({ registryOptions: ctx.registryOptions }).start(SESSION, 'startup', ctx.id);
    await cli(ctx, github, ['off']);
    const context = says(ctx, 'A, but keep the rulesets on', SESSION);
    const answer = ['setup', '--answers', `${/--answers "([^:"]+): ANSWER"/.exec(context)[1]}: A`, '--ticket', /--ticket ([0-9a-f]{32})/.exec(context)[1]];
    assert.match((await cli(ctx, github, answer, inChat(SESSION))).out, STILL);
    const { out } = await cli(ctx, github, [command], inChat(SESSION));
    assert.deepEqual(github.events, []);
    assert.match(out, STILL);
  });
}

// ---- the same hole elsewhere ----

test('red-first: the same where the owner\'s message can no longer be read back', async t => {
  const all = await askedAbout(t);
  fs.rmSync(path.join(path.dirname(all.ctx.repo), 'transcripts', `${CHAT}.jsonl`));
  await asksAgain(all);
});

test('control: a yes to the question is used once, also where it waited for a slow read', async t => {
  const { ctx, github, load } = await askedAbout(t);
  load.busy = true;
  await answers(ctx, 'A');
  load.busy = false;
  assert.deepEqual(github.writes, []);
  const { out } = await run(ctx, ['setup']);
  assert.equal(github.writes.length, 1);
  assert.doesNotMatch(out, STILL);
});

test('control: remove toolkit asks again after words that are no reply to the question', async t => {
  const { ctx } = repository(t), chat = removeChat(t, ctx, [SLUG, 'example-owner/one']);
  assert.match(await chat('A, but leave example-owner/one alone', 'A'), STILL);
  assert.match(await chat('what does that do?', 'what does that do?'), STILL);
});
