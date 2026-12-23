'use strict';

// Which of the owner's words count for a governance answer, and what becomes of words that cannot be saved (#1546 rows
// 177, 178 and 182; toolkit-governance-words.cjs). Each case goes through the real prompt check and the real command,
// on a fixture GitHub that records every write.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const test = require('node:test');

const { answers, otherChat, run, says, SLUG } = require('./support/governance-summary-fixture.cjs');
const { askedOnce, quoted, QUESTION, removeChat, repository, send, STILL } = require('./support/governance-later-words-fixture.cjs');

const OTHER = 'session-elsewhere';
// Runs `work` while nothing can be added to the record of the owner's words, as with a full disk or a folder another
// program holds; the next write works again.
async function unsaved(t, work) {
  const mocks = ['appendFileSync', 'writeFileSync'].map(name => {
    const real = fs[name];
    return t.mock.method(fs, name, (file, ...rest) => {
      if (String(file).includes('governance-owner-words')) throw Object.assign(new Error('no space left on device'), { code: 'ENOSPC' });
      return real(file, ...rest);
    });
  });
  try { return await work(); } finally { mocks.forEach(mock => mock.mock.restore()); }
}

// ---- row 177: words said in a chat that was shown nothing ----

test('red-first: in a chat shown nothing, plain words about the branch rules or GitHub\'s settings count', async t => {
  const { ctx, github } = repository(t);
  otherChat(ctx, OTHER);
  await run(ctx, ['setup']);
  for (const words of ['do not touch branch rules', 'please leave the branch protection rules alone', 'hold off on the repo settings',
    // GitHub's own settings are a tab and a page (PR 2218 G2 M1).
    'do not change the settings tab on GitHub', 'leave the settings page alone, no changes there', 'leave my settings/menus alone', 'cancel the settings panel change',
    'I changed my mind about the settings page', 'the settings tab is fine as it is']) {
    const context = says(ctx, '1A');
    says(ctx, words, OTHER);
    askedOnce(await send(ctx, context, '1A'), '1A', words);
    assert.deepEqual(github.writes, [], words);
    // A no ends that answer, and the question waits for the next one.
    await answers(ctx, 'B');
  }
});

test('red-first: in a chat shown nothing, words about an app\'s own settings end no answer', async t => {
  const { ctx, github } = repository(t);
  otherChat(ctx, OTHER);
  await run(ctx, ['setup']);
  const context = says(ctx, '1A');
  for (const words of ['the settings page does not load', 'make the Settings screen darker', 'add a theme to the settings menu', 'settings.json has a typo in it',
    'move the settings button after the logo', 'make the settings page stay open', 'add a settings page instead of the dialog', 'build the answers page later']) says(ctx, words, OTHER);
  const sent = await send(ctx, context, '1A');
  assert.doesNotMatch(sent.out, STILL);
  assert.equal(github.writes.length, 1);
});

// ---- row 178: words that could not be saved ----

test('red-first: words that could not be saved at that moment are asked about, never taken as nothing said', async t => {
  for (const [words, session] of [['cancel that'], ['1B', OTHER]]) {
    const { ctx, github } = repository(t);
    await run(ctx, ['setup']);
    if (session) { const other = otherChat(ctx, session); says(ctx, 'toolkit governance', session); await run(other, ['setup']); }
    const context = says(ctx, '1A');
    await unsaved(t, () => says(ctx, words, session));
    const sent = await send(ctx, context, '1A');
    assert.deepEqual(github.writes, [], words);
    assert.match(sent.out, /^You said 1A, and Toolkit cannot tell whether you wrote more since\. Nothing more was written\.$/m);
    assert.match(sent.out, STILL);
    // The owner's word settles it, and the record works again.
    await answers(ctx, 'A');
    assert.equal(github.writes.length, 1, words);
  }
});

test('red-first: the same for a yes that still stands, and for an answer typed in the owner\'s terminal', async t => {
  const standing = repository(t, { refuse: true });
  await run(standing.ctx, ['setup']);
  await answers(standing.ctx, '1A');
  assert.equal(standing.load.tries, 1, 'GitHub refused it, so the yes stands');
  standing.load.refuse = false;
  await unsaved(t, () => says(standing.ctx, 'forget it'));
  assert.match((await run(standing.ctx, ['setup'])).out, STILL);
  assert.deepEqual(standing.github.writes, []);

  const { ctx, github } = repository(t);
  await run(ctx, ['setup']);
  const context = says(ctx, '1A');
  await unsaved(t, () => run({ ...ctx, cli: { ...ctx.cli, environment: {} } }, ['setup'], { interactive: true, answers: ['1B'] }));
  assert.match((await send(ctx, context, '1A')).out, STILL);
  assert.deepEqual(github.writes, []);
});

// ---- row 182: keeping governance on answers only a turn-off ----

const removing = (t, ctx, answer, names) => removeChat(t, ctx, names)(answer);

test('red-first: Keep all on for remove toolkit leaves an agreed settings fix as it was: it is applied, and no "no" is quoted', async t => {
  for (const [answer, names] of [['C', [SLUG]], ['B example-owner/one', [SLUG, 'example-owner/one']]]) {
    const { ctx, github, load } = repository(t, { refuse: true });
    await run(ctx, ['setup']);
    await answers(ctx, '1A');
    load.refuse = false;
    const kept = await removing(t, ctx, answer, names);
    if (answer === 'C') assert.match(kept, /^Kept on: /m);
    const after = await run(ctx, ['setup']);
    assert.match(after.out, /^GitHub settings: your earlier yes to this same fix stands/m, after.out);
    assert.doesNotMatch(after.out, STILL);
    assert.ok(!after.out.includes(quoted('yes to the GitHub settings fix', 'no')), after.out);
    assert.equal(github.writes.length, 1, answer);
  }
});

test('control: a no to the settings fix itself still ends it, also after Keep all on', async t => {
  const { ctx, github, load } = repository(t, { refuse: true });
  await run(ctx, ['setup']);
  await answers(ctx, '1A');
  load.refuse = false;
  await removing(t, ctx, 'C');
  says(ctx, 'do not fix the settings');
  const after = await run(ctx, ['setup']);
  assert.deepEqual(github.writes, []);
  assert.ok(after.out.includes('then: "do not fix the settings".'), after.out);
  assert.doesNotMatch(after.out, /"C"/);
  assert.doesNotMatch(after.out, /earlier yes to this same fix stands/);
  assert.ok(!QUESTION.test(after.out) || /^1\. /m.test(after.out));
});
