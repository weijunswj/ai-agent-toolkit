'use strict';

// #1546 row 160 (owner, 18 December 2026, INT-TK421-1768): SQAG's owner answered "A" and later "c", and
// both were refused only because they came more than 30 minutes after the table was shown. A late answer
// now reads GitHub again and is used when nothing the owner was shown has changed; when anything did, it
// is refused exactly as before, with what stands now shown and nothing written.

const assert = require('node:assert/strict');
const path = require('node:path');
const test = require('node:test');

const scripts = path.join(__dirname, '..', 'scripts');
const { BankTickets } = require(path.join(scripts, 'toolkit-governance-bank.cjs'));
const { SESSION, SLUG, run, tickets, epochOf, fakeGitHub, governedSince } = require('./support/governance-summary-fixture.cjs');

// The ticket the prompt hook gives the owner's answer 40 minutes after the summary was shown.
async function lateReply(ctx, answer) {
  const shown = tickets(ctx).pendingFor(SESSION, epochOf(ctx));
  assert.ok(shown, 'the summary was noted');
  const later = new Date(Date.now() + 40 * 60 * 1000);
  const bank = new BankTickets({ registryOptions: ctx.registryOptions, now: () => later });
  assert.equal(bank.issue(SESSION, epochOf(ctx)), null, 'past the half hour, no ordinary ticket');
  const ticket = bank.issue(SESSION, epochOf(ctx), null, { late: true });
  assert.ok(ticket, 'a late answer gets its ticket');
  return run(ctx, ['setup', '--answers', `${shown.bank_reference}: ${answer}`, '--ticket', ticket]);
}

test('red-first: an answer past its 30-minute window is used when a fresh read finds what was shown unchanged', async t => {
  const ctx = governedSince(t);
  const github = fakeGitHub(ctx);
  assert.equal((await run(ctx, ['setup'])).code, 0);
  const yes = await lateReply(ctx, '1A');
  assert.equal(yes.code, 0, yes.err);
  assert.doesNotMatch(yes.out, /What Toolkit showed has changed/);
  assert.deepEqual(github.writes, [['protection ruleset', SLUG, ['plain-text'], null]]);
});

test('an answer past its 30-minute window is refused as before when anything shown has changed', async t => {
  const ctx = governedSince(t);
  const github = fakeGitHub(ctx);
  assert.equal((await run(ctx, ['setup'])).code, 0);
  github.alerts = 'disabled';
  const changed = await lateReply(ctx, '1A');
  assert.equal(changed.code, 0, changed.err);
  assert.match(changed.out, /^What Toolkit showed has changed since, so the answer was not used and nothing was written\. What changed: [^\n]*Security settings[^\n]*Here it is as it stands now:$/m);
  assert.deepEqual(github.writes, [], 'nothing written');
});

test('past the day a late reply is heard, no ticket is given', t => {
  const ctx = governedSince(t);
  const bank = new BankTickets({ registryOptions: ctx.registryOptions });
  const epoch = 'b'.repeat(32);
  bank.shown(SESSION, { epoch, repositoryId: 'repo-id', root: ctx.repo, bankReference: 'c'.repeat(32) });
  const days = new BankTickets({ registryOptions: ctx.registryOptions, now: () => new Date(Date.now() + 25 * 60 * 60 * 1000) });
  assert.equal(days.issue(SESSION, epoch, null, { late: true }), null);
});
