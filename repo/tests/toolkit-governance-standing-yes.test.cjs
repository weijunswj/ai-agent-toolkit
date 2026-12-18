'use strict';

// #1546 row 162 (owner, 18 December 2026, INT-TK421-1768): SQAG's owner said yes to a GitHub settings fix
// and was asked the same fix again. An owner's yes now stands for the same item and the same fix until
// that item changes: the same fix is applied under it and not asked again, and a fix that changed is asked
// once, exactly as strictly as before.

const assert = require('node:assert/strict');
const path = require('node:path');
const test = require('node:test');

const scripts = path.join(__dirname, '..', 'scripts');
const parts = require(path.join(scripts, 'toolkit-governance-parts.cjs'));
const governance = require(path.join(scripts, 'toolkit-governance-state.cjs'));
const { run, reply, askAgain, fakeGitHub, governedSince } = require('./support/governance-summary-fixture.cjs');

const QUESTION = /\*\*Question: Fix the drifted GitHub settings\?\*\*/;
const STANDS = /^GitHub settings: your earlier yes to this same fix stands \(it changes nothing else\), so Toolkit applies it now and does not ask again\. A fix that changes is asked once\.$/m;

// A repository whose branch protection drifted, where GitHub refuses the protection write, so the fix
// is still there after the owner's yes.
function refusedFix(t) {
  const ctx = governedSince(t);
  const github = fakeGitHub(ctx);
  const tried = [];
  ctx.cli = { ...ctx.cli, protectionWriter: (slug, checks) => { tried.push([slug, checks]); return { ok: false, reason: 'forbidden' }; } };
  const id = governance.governanceState(ctx.repo, ctx.registryOptions).repository_id;
  return { ctx, github, tried, yes: () => parts.yesOf(ctx.registryOptions, id) };
}

test('red-first: an owner\'s yes stands for the same fix: it is applied again and never asked again', async t => {
  const { ctx, tried, yes } = refusedFix(t);
  const shown = await run(ctx, ['setup']);
  assert.match(shown.out, QUESTION);
  const first = await reply(ctx, '1A');
  assert.match(first.out, /GitHub refused the write/);
  assert.equal(tried.length, 1);
  assert.ok(yes(), 'the yes is kept');
  askAgain(ctx);
  const again = await run(ctx, ['setup']);
  assert.equal(again.code, 0, again.err);
  assert.match(again.out, STANDS);
  assert.doesNotMatch(again.out, QUESTION, 'the same fix is not asked again');
  assert.equal(tried.length, 2, 'it is applied under the yes the owner gave');
});

test('a fix that changed is asked once, and the old yes covers nothing', async t => {
  const { ctx, github, tried, yes } = refusedFix(t);
  await run(ctx, ['setup']);
  await reply(ctx, '1A');
  github.alerts = 'disabled';
  askAgain(ctx);
  const changed = await run(ctx, ['setup']);
  assert.doesNotMatch(changed.out, STANDS);
  assert.match(changed.out, QUESTION, 'the changed fix is asked');
  assert.equal(tried.length, 1, 'nothing written without a new yes');
  assert.equal(yes(), null, 'the yes to the old fix is gone');
});

test('a no to the fix leaves no yes standing', async t => {
  const { ctx, tried, yes } = refusedFix(t);
  await run(ctx, ['setup']);
  await reply(ctx, '1A');
  askAgain(ctx);
  ctx.cli = { ...ctx.cli, protectionWriter: (slug, checks) => { tried.push([slug, checks]); return { ok: false, reason: 'forbidden' }; } };
  parts.recordYes(ctx.registryOptions, governance.governanceState(ctx.repo, ctx.registryOptions).repository_id, null);
  const asked = await run(ctx, ['setup']);
  assert.match(asked.out, QUESTION);
  assert.equal((await reply(ctx, '1B')).code, 0);
  assert.equal(yes(), null);
});
