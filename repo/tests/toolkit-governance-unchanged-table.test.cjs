'use strict';

// #1546 row 159 (owner, 18 December 2026, INT-TK421-1767): SQAG's controller showed the same governance
// table many times in one chat ("1.5 ... your controller, task #605"; "Not read just now ... Your agent
// finds out why and reads them again") and nobody acted. A table unchanged since it was last shown in
// that chat is now one line naming what is owed and by whom, and a row not read is read once more before
// anything is shown.

const assert = require('node:assert/strict');
const path = require('node:path');
const test = require('node:test');

const scripts = path.join(__dirname, '..', 'scripts');
const protection = require(path.join(scripts, 'toolkit-governance-protection.cjs'));
const { SessionEpochs } = require(path.join(scripts, 'toolkit-governance-gate.cjs'));
const { inChat, rowOf, SESSION, run, reply, tickets, epochOf, fakeGitHub, governedSince } = require('./support/governance-summary-fixture.cjs');

const timedOut = () => ({ status: null, signal: 'SIGTERM', stdout: '', stderr: '', error: Object.assign(new Error('spawnSync gh ETIMEDOUT'), { code: 'ETIMEDOUT' }) });

test('red-first: a table unchanged since it was shown in this chat is one line naming what is owed and by whom; its question still takes the answer', async t => {
  const ctx = governedSince(t);
  const github = fakeGitHub(ctx);
  const first = await run(ctx, ['setup']);
  assert.equal(first.code, 0, first.err);
  assert.match(first.out, /^\| 1\.5 \| Branch protection and rulesets \|/m);
  const reference = tickets(ctx).pendingFor(SESSION, epochOf(ctx)).bank_reference;
  const again = await run(ctx, ['setup']);
  assert.equal(again.code, 0, again.err);
  assert.doesNotMatch(again.out, /^\| /m, 'the same table is not shown twice in one chat');
  assert.doesNotMatch(again.out, /\*\*Question:/, 'nor its question asked again');
  const line = again.out.split('\n').find(text => text.startsWith('Governance here is as shown earlier in this chat'));
  assert.ok(line, again.out);
  assert.match(line, /: 1 waiting for you \(1\.5 Branch protection and rulesets\)\. Say toolkit governance to see the table\.$/);
  // Still open for what was shown: the owner's answer to it is used.
  assert.equal(tickets(ctx).pendingFor(SESSION, epochOf(ctx)).bank_reference, reference);
  const yes = await reply(ctx, '1A');
  assert.equal(yes.code, 0, yes.err);
  assert.equal(github.writes.length, 1, 'the answer to what was shown is applied');
});

test('a row that changed since it was shown shows the whole table again (a change that leaves the questions as they were: the Live lanes case in the table test)', async t => {
  const ctx = governedSince(t);
  const github = fakeGitHub(ctx);
  assert.equal((await run(ctx, ['setup'])).code, 0);
  github.alerts = 'disabled';
  const changed = await run(ctx, ['setup']);
  assert.equal(changed.code, 0, changed.err);
  assert.match(changed.out, /^\| 1\.5 \| Branch protection and rulesets \|/m, 'the whole table');
  assert.doesNotMatch(changed.out, /as shown earlier in this chat/);
});

test('red-first: a row not read is read once more before the table is shown', async t => {
  const ctx = governedSince(t);
  fakeGitHub(ctx);
  // The first protection read runs out of time, as on a busy computer; the next one answers.
  const answering = ctx.cli.protectionReader;
  let calls = 0;
  ctx.cli = { ...ctx.cli, protectionReader: slug => (calls++ === 0 ? protection.ghProtectionReader(slug, { spawn: timedOut }) : answering(slug)) };
  const shown = await run(ctx, ['setup']);
  assert.equal(shown.code, 0, shown.err);
  assert.ok(calls >= 2, 'read again');
  assert.doesNotMatch(rowOf(shown.out, 'Branch protection and rulesets'), /NOT READ/, 'the row shown is the second read');
});

// PR 2186 G2 L4: each new chat showed the same table and asked its question again.
test('red-first: a table unchanged since another chat showed it is one line there; typing toolkit governance still shows it', async t => {
  const ctx = governedSince(t);
  const github = fakeGitHub(ctx);
  assert.equal((await run(ctx, ['setup'])).code, 0);
  const CHAT = 'session-other';
  const epochs = new SessionEpochs({ registryOptions: ctx.registryOptions });
  epochs.start(CHAT, 'startup', null);
  const other = { ...ctx, cli: { ...ctx.cli, environment: { TOOLKIT_HOST_SESSION: CHAT } } };
  const line = await run(other, ['setup']);
  assert.equal(line.code, 0, line.err);
  assert.doesNotMatch(line.out, /^\| |\*\*Question:/m);
  assert.match(line.out, /^Governance here is as last shown to you in another chat \(\d{4}-\d\d-\d\d\), so the table is not shown again: 1 waiting for you \(1\.5 Branch protection and rulesets\)\. Say toolkit governance to see the table\.$/m);
  assert.equal(tickets(ctx).pendingFor(CHAT, epochs.get(CHAT)), null, 'nothing was shown here, so no answer is taken here');
  // The owner types toolkit governance in that chat: the prompt hook notes it, and the table is shown and answerable.
  tickets(ctx).ask(CHAT, epochs.get(CHAT));
  const asked = await run(other, ['setup']);
  assert.match(asked.out, /^\| 1\.5 \| Branch protection and rulesets \|/m);
  assert.ok(tickets(ctx).pendingFor(CHAT, epochs.get(CHAT)));
  // Anything changed is shown in full in any chat.
  github.alerts = 'disabled';
  const NEXT = 'session-third';
  epochs.start(NEXT, 'startup', null);
  const changed = await run({ ...ctx, cli: { ...ctx.cli, environment: { TOOLKIT_HOST_SESSION: NEXT } } }, ['setup']);
  assert.match(changed.out, /^\| 1\.5 \|/m);
});

// PR 2205 G2 M2: a chat the hooks did not mark (a Codex chat whose hooks wait to be trusted again) got the one line
// each time, and the line's own advice, to say toolkit governance, printed it again.
test('red-first: a chat Toolkit\'s hooks did not mark gets the whole table each time, and is told a reply there cannot be recorded', async t => {
  const ctx = governedSince(t);
  fakeGitHub(ctx);
  assert.equal((await run(ctx, ['setup'])).code, 0);
  const unmarked = inChat(ctx, 'session-without-hooks');
  for (const time of ['first', 'again']) {
    const shown = await run(unmarked, ['setup']);
    assert.match(shown.out, /^\| 1\.5 \| Branch protection and rulesets \|/m, time);
    assert.match(shown.out, /^Toolkit could not note this for this session \(its session-start hook did not mark it/m, time);
  }
});
