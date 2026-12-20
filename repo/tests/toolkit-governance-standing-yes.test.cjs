'use strict';

// #1546 row 162 (owner, 18 December 2026, INT-TK421-1768): SQAG's owner said yes to a GitHub settings fix
// and was asked the same fix again. An owner's yes now stands for the same item and the same fix until
// that item changes: the same fix is applied under it and not asked again, and a fix that changed is asked
// once, exactly as strictly as before.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const scripts = path.join(__dirname, '..', 'scripts');
const parts = require(path.join(scripts, 'toolkit-governance-parts.cjs'));
const governance = require(path.join(scripts, 'toolkit-governance-state.cjs'));
const protection = require(path.join(scripts, 'toolkit-governance-protection.cjs'));
const { fixture, healthy, rowOf, run, reply, askAgain, fakeGitHub, governedSince, QUIET } = require('./support/governance-summary-fixture.cjs');

const refuse = (file, real) => (target, ...rest) => { if (path.resolve(String(target)) === path.resolve(file)) throw Object.assign(new Error('busy'), { code: 'EBUSY' }); return real(target, ...rest); };
const QUESTION = /\*\*Question: Fix the drifted GitHub settings\?\*\*/;
const STANDS = /^GitHub settings: your earlier yes to this same fix stands \(it changes nothing else\), so Toolkit applies it now and does not ask again\. A fix that changes is asked once\. To take the yes back, say do not fix the settings\.$/m;

// A repository whose branch protection drifted, where GitHub refuses the protection write, so the fix
// is still there after the owner's yes.
function refusedFix(t) {
  const ctx = governedSince(t);
  const github = fakeGitHub(ctx);
  const tried = [];
  ctx.cli = { ...ctx.cli, protectionWriter: (slug, checks) => { tried.push([slug, checks]); return { ok: false, reason: 'forbidden' }; } };
  const id = governance.governanceState(ctx.repo, ctx.registryOptions).repository_id;
  return { ctx, github, tried, yes: () => parts.yesOf(ctx.registryOptions, id, 'settings') };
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

// G2 round 1 M1: a yes covers one pending fix. Once that fix reads back applied, the item is current and the
// yes is spent: the same drift coming back later (the owner removed the ruleset) is a new item, asked again.
test('red-first: a yes is spent once its fix reads back applied, so the same drift later is asked again', async t => {
  const ctx = governedSince(t);
  const github = fakeGitHub(ctx);
  const id = governance.governanceState(ctx.repo, ctx.registryOptions).repository_id;
  assert.match((await run(ctx, ['setup'])).out, QUESTION);
  const applied = await reply(ctx, '1A');
  assert.equal(applied.code, 0, applied.err);
  assert.deepEqual(github.writes.map(entry => entry[0]), ['protection ruleset'], 'the fix is written once');
  assert.equal(parts.yesOf(ctx.registryOptions, id, 'settings'), null, 'the yes is spent once the fix reads back applied');
  github.own = null;
  askAgain(ctx);
  const later = await run(ctx, ['setup']);
  assert.equal(later.code, 0, later.err);
  assert.doesNotMatch(later.out, STANDS, 'no earlier yes is used');
  assert.match(later.out, QUESTION, 'the drift that came back is asked again');
  assert.equal(github.writes.length, 1, 'nothing is written without a new yes');
});

// PR 2186 G2 M6: the ruleset was applied and read back while the security read ran out of time. The yes was
// kept, so after the owner removed the ruleset the next setup wrote it again with no question.
test('red-first: a yes is spent once a part of its fix reads back, even while another part cannot be read', async t => {
  const ctx = governedSince(t);
  const github = fakeGitHub(ctx);
  const answering = ctx.cli.securityReader;
  assert.match((await run(ctx, ['setup'])).out, QUESTION);
  // From the write on, the security read runs out of time.
  const write = ctx.cli.protectionWriter;
  let busy = false;
  ctx.cli = { ...ctx.cli, protectionWriter: (...args) => { busy = true; return write(...args); }, securityReader: (...args) => (busy ? { ok: false, reason: 'gh-timed-out' } : answering(...args)) };
  await reply(ctx, '1A');
  assert.deepEqual(github.writes.map(entry => entry[0]), ['protection ruleset']);
  // The owner removes the ruleset; every read answers again.
  github.own = null;
  ctx.cli = { ...ctx.cli, securityReader: answering };
  askAgain(ctx);
  const later = await run(ctx, ['setup']);
  assert.doesNotMatch(later.out, STANDS, 'no earlier yes is used');
  assert.match(later.out, QUESTION, 'the owner is asked again');
  assert.equal(github.writes.length, 1, 'the ruleset the owner removed is never written back without a new yes');
});

// The same, where GitHub took the write but the read-back of the write itself ran out of time: the yes is
// spent by the later read that shows the ruleset, though the security read still does not answer.
test('red-first: a fix part seen in place on a later, partly failed read spends the yes', async t => {
  const { ctx, github, yes } = refusedFix(t);
  await run(ctx, ['setup']);
  await reply(ctx, '1A');
  assert.ok(yes(), 'refused, so the yes is kept');
  const answering = ctx.cli.securityReader;
  github.own = protection.protectionRulesetBody(['plain-text']);
  ctx.cli = { ...ctx.cli, securityReader: () => ({ ok: false, reason: 'gh-timed-out' }) };
  await run(ctx, ['setup']);
  assert.equal(yes(), null, 'spent');
  github.own = null;
  ctx.cli = { ...ctx.cli, securityReader: answering };
  askAgain(ctx);
  const later = await run(ctx, ['setup']);
  assert.doesNotMatch(later.out, STANDS);
  assert.match(later.out, QUESTION);
});

test('red-first: a fix that is smaller only because part of it could not be read keeps its yes: nothing is asked or written until it all reads', async t => {
  const { ctx, github, tried, yes } = refusedFix(t);
  github.alerts = 'disabled';
  ctx.cli = { ...ctx.cli, securityWriter: (slug, plan) => Object.keys(plan).filter(key => plan[key]).map(setting => ({ setting, ok: false, reason: 'forbidden' })) };
  await run(ctx, ['setup']);
  await reply(ctx, '1A');
  assert.ok(yes());
  assert.equal(tried.length, 1);
  const answering = ctx.cli.securityReader;
  ctx.cli = { ...ctx.cli, securityReader: () => ({ ok: false, reason: 'gh-timed-out' }) };
  askAgain(ctx);
  const partly = await run(ctx, ['setup']);
  assert.match(partly.out, /^GitHub settings: your earlier yes to this same fix is kept\. Part of it could not be read just now/m);
  assert.doesNotMatch(partly.out, QUESTION);
  assert.equal(tried.length, 1, 'nothing written on a read that did not finish');
  ctx.cli = { ...ctx.cli, securityReader: answering };
  const whole = await run(ctx, ['setup']);
  assert.match(whole.out, STANDS);
  assert.equal(tried.length, 2, 'applied once every part reads');
});

// PR 2186 G2 L4: only the settings fix kept a yes; the programme file update and the copies cleanup were
// asked again after GitHub, or a file, failed the first try.
const UPDATE = /\*\*Question: Bring the programme file up to date\?\*\*/;
// A repository whose programme file is behind this Toolkit, where GitHub refuses to prepare the update
// until `github.up`.
function behind(t) {
  const ctx = fixture(t, { quiet: true, minToolkit: '0.1.0' });
  const github = { up: false, open: null, prepared: 0 };
  ctx.cli = { ...QUIET, switchTransport: { openProgrammeUpdate: () => github.open, openRefresh: () => null,
    publishProgrammeUpdate: () => {
      if (!github.up) throw Object.assign(new Error('busy'), { code: 'GH_TIMED_OUT' });
      github.prepared += 1;
      return { number: 12, url: 'https://github.com/toolkit-test-fixture/card/pull/12' };
    } } };
  return { ctx, github };
}

test('red-first: a yes to the programme file update stands until it is prepared, then is spent', async t => {
  const { ctx, github } = behind(t);
  assert.match((await run(ctx, ['setup'])).out, UPDATE);
  const failed = await reply(ctx, '1A');
  assert.match(failed.err, /The programme file update could not be prepared \(GH_TIMED_OUT\)/);
  github.up = true;
  askAgain(ctx);
  const again = await run(ctx, ['setup']);
  assert.match(again.out, /^Programme file: your earlier yes to this same update stands/m);
  assert.match(again.out, /Prepared https:\/\/github\.com\/toolkit-test-fixture\/card\/pull\/12/);
  assert.equal(github.prepared, 1);
  // Closed unmerged: the same update offered again is a new question.
  askAgain(ctx);
  const closed = await run(ctx, ['setup']);
  assert.match(closed.out, UPDATE);
  assert.equal(github.prepared, 1, 'never prepared again without a new yes');
});

test('a programme file update still refused under a standing yes is not asked again, and says so', async t => {
  const { ctx, github } = behind(t);
  await run(ctx, ['setup']);
  await reply(ctx, '1A');
  askAgain(ctx);
  const again = await run(ctx, ['setup']);
  assert.equal(again.code, 0, again.err);
  assert.match(again.out, /could not be prepared \(GH_TIMED_OUT\)/);
  assert.doesNotMatch(again.out, UPDATE);
  assert.match(again.out, /It is behind this Toolkit\. Your earlier yes stands, so Toolkit does it the next time this runs and does not ask again/);
  assert.equal(github.prepared, 0);
});

test('red-first: a yes to cleaning up copies stands while the same copies could not be removed, then is spent', async t => {
  const ctx = healthy(t);
  const copy = path.join(ctx.repo, 'AGENTS.md');
  const put = () => fs.writeFileSync(copy, ctx.copy);
  put();
  assert.match(rowOf((await run(ctx, ['setup'])).out, 'Toolkit instruction copies'), /say clean up copies/);
  // The file cannot be removed or written just now (another program holds it).
  const held = ['rmSync', 'writeFileSync'].map(name => t.mock.method(fs, name, refuse(copy, fs[name])));
  await reply(ctx, 'clean up copies');
  held.forEach(mock => mock.mock.restore());
  assert.ok(fs.readFileSync(copy, 'utf8') === ctx.copy, 'still there');
  askAgain(ctx);
  const again = await run(ctx, ['setup']);
  assert.match(again.out, /^Toolkit instruction copies: your earlier yes to removing these same copies stands/m);
  assert.ok(!fs.existsSync(copy) || fs.readFileSync(copy, 'utf8') !== ctx.copy, 'removed under that yes');
  put();
  askAgain(ctx);
  const back = await run(ctx, ['setup']);
  assert.doesNotMatch(back.out, /your earlier yes/);
  assert.match(rowOf(back.out, 'Toolkit instruction copies'), /say clean up copies/);
  assert.ok(fs.readFileSync(copy, 'utf8') === ctx.copy, 'not removed again without a new yes');
});
