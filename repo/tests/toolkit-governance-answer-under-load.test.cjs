'use strict';

// SQAG takeover review A2 (18 December 2026): on a laptop at full CPU, GitHub reads ran out of time
// between the summary being shown and the owner's answer, so the answer was refused with "What Toolkit
// showed has changed", again and again; and a change Toolkit itself had just applied (1A, a ruleset)
// refused the owner's next answer the same way. A read that ran out of time is now read once more and
// never counts as a change (the answer is refused, said so, and stays open for what was shown), and the
// summary after an answer that changed it is shown again, so the owner's next answer goes with it.

const assert = require('node:assert/strict');
const path = require('node:path');
const test = require('node:test');

const scripts = path.join(__dirname, '..', 'scripts');
const protection = require(path.join(scripts, 'toolkit-governance-protection.cjs'));
const { rowOf, SESSION, SLUG, run, reply, tickets, epochOf, fakeGitHub, governedSince } = require('./support/governance-summary-fixture.cjs');

// `gh` as Node's spawnSync returns it when the call ran past its time limit on a busy computer.
const timedOut = () => ({ status: null, signal: 'SIGTERM', stdout: '', stderr: '', error: Object.assign(new Error('spawnSync gh ETIMEDOUT'), { code: 'ETIMEDOUT' }) });

test('a GitHub read that runs out of time never counts as a change: the answer is refused, said so, and stays open for what was shown', async t => {
  const ctx = governedSince(t);
  const github = fakeGitHub(ctx);
  const shown = await run(ctx, ['setup']);
  assert.equal(shown.code, 0, shown.err);
  assert.match(shown.out, /^1\. \*\*Question: Fix the drifted GitHub settings\?\*\*$/m);
  const shownReference = tickets(ctx).pendingFor(SESSION, epochOf(ctx)).bank_reference;
  // The computer is at full load: every protection read runs out of time, through the real reader.
  const answering = ctx.cli.protectionReader;
  ctx.cli = { ...ctx.cli, protectionReader: slug => protection.ghProtectionReader(slug, { spawn: timedOut }) };
  const busy = await reply(ctx, '1A');
  assert.equal(busy.code, 0, busy.err);
  assert.doesNotMatch(busy.out, /What Toolkit showed has changed/);
  assert.match(busy.out, /^Toolkit could not read 1\.5 Branch protection and rulesets just now \(a read ran out of time, as on a busy computer, or failed\), so it cannot tell whether what it showed has changed, and a read it could not make never counts as a change\. The answer was not used and nothing was written\. It stays open for what was shown: say it again in a moment\.$/m);
  assert.doesNotMatch(busy.out, /^\| /m, 'the half-read table is not shown in place of what the owner saw');
  assert.deepEqual(github.writes, [], 'refused: nothing is written on a read that did not finish');
  assert.equal(tickets(ctx).pendingFor(SESSION, epochOf(ctx)).bank_reference, shownReference, 'still open for what was shown');
  // GitHub answers again: the same answer, said again, is used.
  ctx.cli = { ...ctx.cli, protectionReader: answering };
  const yes = await reply(ctx, '1A');
  assert.equal(yes.code, 0, yes.err);
  assert.deepEqual(github.writes, [['protection ruleset', SLUG, ['plain-text'], null]]);
});

test('a read that fails for any other reason is not used either', async t => {
  const ctx = governedSince(t);
  const github = fakeGitHub(ctx);
  assert.equal((await run(ctx, ['setup'])).code, 0);
  ctx.cli = { ...ctx.cli, protectionReader: () => ({ ok: false, reason: 'forbidden' }) };
  const refused = await reply(ctx, '1A');
  assert.equal(refused.code, 0, refused.err);
  assert.match(refused.out, /^Toolkit could not read 1\.5 Branch protection and rulesets just now /m);
  assert.deepEqual(github.writes, [], 'never applied on a read that did not answer');
});

test('a change Toolkit itself just applied does not refuse the owner\'s next answer: the summary is shown again with it', async t => {
  const ctx = governedSince(t);
  const github = fakeGitHub(ctx);
  assert.equal((await run(ctx, ['setup'])).code, 0);
  const yes = await reply(ctx, '1A');
  assert.equal(yes.code, 0, yes.err);
  assert.deepEqual(github.writes, [['protection ruleset', SLUG, ['plain-text'], null]]);
  // The summary as the change left it is shown again, and the next answer goes with it.
  assert.match(yes.out, /^With that change, here it is as it stands now:$/m);
  assert.equal(rowOf(yes.out, 'Branch protection and rulesets'), '| 1.5 | Branch protection and rulesets | Set up with governance, as the visibility allows | ON | A. CURRENT | - |');
  const next = await reply(ctx, 'change store');
  assert.equal(next.code, 0, next.err);
  assert.doesNotMatch(next.out, /What Toolkit showed has changed/);
  assert.match(next.out, /^A new evidence store is set up with the controller\. Nothing changed here\.$/m);
});
