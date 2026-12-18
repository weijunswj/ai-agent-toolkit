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
const { rowOf, SESSION, run, reply, tickets, epochOf, fakeGitHub, governedSince } = require('./support/governance-summary-fixture.cjs');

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
