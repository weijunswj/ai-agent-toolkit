'use strict';

// SQAG takeover review A2 (18 December 2026): on a laptop at full CPU, GitHub reads ran out of time
// between the summary being shown and the owner's answer, so the answer was refused with "What Toolkit
// showed has changed", again and again; and a change Toolkit itself had just applied (1A, a ruleset)
// refused the owner's next answer the same way. A read that ran out of time is now read once more and
// never counts as a change: the answer is kept, and used by itself once a later read works and shows
// nothing changed (INT-TK421-1775). The summary after an answer that changed it is shown again, so the
// owner's next answer goes with it.

const assert = require('node:assert/strict');
const path = require('node:path');
const test = require('node:test');

const scripts = path.join(__dirname, '..', 'scripts');
const protection = require(path.join(scripts, 'toolkit-governance-protection.cjs'));
const governance = require(path.join(scripts, 'toolkit-governance-state.cjs'));
const cache = require(path.join(scripts, 'toolkit-governance-binding.cjs'));
const { askAgain, rowOf, SESSION, SLUG, run, reply, tickets, epochOf, fakeGitHub, governedSince } = require('./support/governance-summary-fixture.cjs');

// `gh` as Node's spawnSync returns it when the call ran past its time limit on a busy computer.
const KEPT = /^Your answer is kept, not used yet: a read of 1\.5 Branch protection and rulesets ran out of time on this computer \(as when it is busy\) or failed, so Toolkit cannot tell whether what it showed has changed\. Nothing was written\.$/m;
const USED = /^The read works now and nothing Toolkit showed has changed, so your earlier answer is used:$/m;
const timedOut = () => ({ status: null, signal: 'SIGTERM', stdout: '', stderr: '', error: Object.assign(new Error('spawnSync gh ETIMEDOUT'), { code: 'ETIMEDOUT' }) });

// The summary shown, then the owner's 1A while every protection read runs out of time through the real
// reader. `quiet()` ends the load.
async function answeredUnderLoad(t, answer = '1A') {
  const ctx = governedSince(t);
  const github = fakeGitHub(ctx);
  const shown = await run(ctx, ['setup']);
  assert.match(shown.out, /^1\. \*\*Question: Fix the drifted GitHub settings\?\*\*$/m);
  const reference = tickets(ctx).pendingFor(SESSION, epochOf(ctx)).bank_reference;
  const answering = ctx.cli.protectionReader;
  let loaded = true;
  ctx.cli = { ...ctx.cli, protectionReader: slug => (loaded ? protection.ghProtectionReader(slug, { spawn: timedOut }) : answering(slug)) };
  const busy = await reply(ctx, answer);
  return { ctx, github, reference, busy, quiet: () => { loaded = false; } };
}

test('red-first: an answer whose read ran out of time is kept, not refused and not applied, and a later read that shows nothing changed uses it', async t => {
  const { ctx, github, reference, busy, quiet } = await answeredUnderLoad(t);
  assert.equal(busy.code, 0, busy.err);
  assert.match(busy.out, KEPT);
  assert.doesNotMatch(busy.out, /GitHub could not|What Toolkit showed has changed|say it again in a moment/);
  assert.doesNotMatch(busy.out, /^\| /m, 'the half-read table is not shown in place of what the owner saw');
  assert.match(busy.out, /^Agents: [^\n]*setup --wait once, in the background/m);
  assert.deepEqual(github.writes, [], 'nothing is written on a read that did not finish');
  assert.equal(tickets(ctx).pendingFor(SESSION, epochOf(ctx)).bank_reference, reference, 'a new answer to what was shown is still taken');
  // Still at full load: still kept.
  const still = await run(ctx, ['setup']);
  assert.match(still.out, /^Your answer is still kept, not used yet/m);
  assert.deepEqual(github.writes, []);
  quiet();
  const used = await run(ctx, ['setup']);
  assert.equal(used.code, 0, used.err);
  assert.match(used.out, USED);
  assert.deepEqual(github.writes, [['protection ruleset', SLUG, ['plain-text'], null]], 'the owner typed it once');
  // Used once: the same drift coming back is a new question.
  github.own = null;
  askAgain(ctx);
  const later = await run(ctx, ['setup']);
  assert.doesNotMatch(later.out, USED);
  assert.match(later.out, /\*\*Question: Fix the drifted GitHub settings\?\*\*/);
  assert.equal(github.writes.length, 1);
});

test('red-first: setup --wait reads again by itself and uses the kept answer; at its limit it stops and keeps it', async t => {
  const { ctx, github, quiet } = await answeredUnderLoad(t);
  let now = 0, sleeps = 0;
  ctx.cli = { ...ctx.cli, waitClock: { now: () => now, sleep: async ms => { now += 10 * ms; } } };
  const stopped = await run(ctx, ['setup', '--wait']);
  assert.equal(stopped.code, 2);
  assert.match(stopped.out, /a read still did not finish on this computer after \d+ minutes/);
  assert.equal(stopped.out.match(/^Agents: /gm).length, 1);
  assert.deepEqual(github.writes, []);
  ctx.cli = { ...ctx.cli, waitClock: { now: () => now, sleep: async ms => { now += ms; sleeps += 1; quiet(); } } };
  const used = await run(ctx, ['setup', '--wait']);
  assert.equal(used.code, 0, used.err);
  assert.match(used.out, USED);
  assert.equal(used.out.match(/^Agents: /gm).length, 1);
  assert.equal(sleeps, 1);
  assert.equal(github.writes.length, 1);
});

test('red-first: a kept answer is dropped when something did change: the table is shown again with it, and nothing is written', async t => {
  const { ctx, github, quiet } = await answeredUnderLoad(t);
  github.alerts = 'disabled';
  quiet();
  const changed = await run(ctx, ['setup']);
  assert.match(changed.out, /^What Toolkit showed has changed since, so your earlier answer \(1A\) was not used and nothing was written\. What changed: [^\n]*Security settings/m);
  assert.match(changed.out, /^\| 1\.5 \|/m);
  assert.deepEqual(github.writes, []);
  github.alerts = 'enabled';
  const back = await run(ctx, ['setup']);
  assert.doesNotMatch(back.out, USED, 'a dropped answer never comes back');
  assert.deepEqual(github.writes, []);
});

test('a new answer takes the place of the kept one, and another chat never uses it', async t => {
  const { ctx, github, quiet } = await answeredUnderLoad(t);
  quiet();
  const other = { ...ctx, cli: { ...ctx.cli, environment: { TOOLKIT_HOST_SESSION: 'session-other' } } };
  new (require(path.join(scripts, 'toolkit-governance-gate.cjs')).SessionEpochs)({ registryOptions: ctx.registryOptions }).start('session-other', 'startup', null);
  assert.doesNotMatch((await run(other, ['setup'])).out, USED);
  assert.deepEqual(github.writes, [], 'another chat does not use it');
  const no = await reply(ctx, '1B');
  assert.match(no.out, /^GitHub settings: not changed\./m);
  assert.doesNotMatch((await run(ctx, ['setup'])).out, USED);
  assert.deepEqual(github.writes, [], 'the owner\'s newest answer is the one that counts');
});

test('a read that fails for any other reason keeps the answer too, and never applies it', async t => {
  const ctx = governedSince(t);
  const github = fakeGitHub(ctx);
  assert.equal((await run(ctx, ['setup'])).code, 0);
  ctx.cli = { ...ctx.cli, protectionReader: () => ({ ok: false, reason: 'forbidden' }) };
  const kept = await reply(ctx, '1A');
  assert.equal(kept.code, 0, kept.err);
  assert.match(kept.out, KEPT);
  assert.deepEqual(github.writes, [], 'never applied on a read that did not answer');
});

// PR 2186 G2 L8: the merged programme file's own read said "GitHub could not be read just now", and its answer was lost.
test('red-first: an answer is kept when the merged programme file could not be read either, and the line never blames GitHub', async t => {
  const ctx = governedSince(t);
  const github = fakeGitHub(ctx);
  assert.equal((await run(ctx, ['setup'])).code, 0);
  const stateDir = path.dirname(ctx.registryOptions.registryPath);
  const good = cache.readBindingCache(governance.readIdentity(ctx.repo), stateDir);
  const quiet = ctx.cli;
  ctx.cli = { ...ctx.cli, refresh: () => {
    cache.writeCache(stateDir, { ...good, fetched_at: new Date(Date.now() - 25 * 3600 * 1000).toISOString(), refresh_error: 'read-timed-out' });
    return { refreshed: false, error: 'read-timed-out' };
  } };
  const busy = await reply(ctx, '1A');
  assert.equal(busy.code, 0, busy.err);
  assert.match(busy.out, /^Your answer is kept, not used yet: a read of the settings merged for this repository ran out of time on this computer/m);
  assert.doesNotMatch(busy.out, /GitHub could not/);
  const unread = await run(ctx, ['setup']);
  assert.match(unread.out, /^Your answer is still kept/m);
  ctx.cli = quiet;
  cache.writeCache(stateDir, { ...good, fetched_at: new Date().toISOString() });
  const used = await run(ctx, ['setup']);
  assert.match(used.out, USED);
  assert.equal(github.writes.length, 1);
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
