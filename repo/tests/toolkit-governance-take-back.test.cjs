'use strict';

// PR 2205 G2 M1: an owner's yes stands until its fix is done, so a run GitHub refused is tried again by the next
// setup. Their later no was refused ("What Toolkit showed has changed"), because the yes had taken its question out
// of the table, and the fix was tried again. A no now ends the yes for each kind it can stand for, and after words
// Toolkit cannot place the owner is asked first whether it still goes ahead. And L1: a yes to the programme file update ends once its pull
// request is seen open, also where GitHub's answer to making it was lost.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const { answers, askAgain, fakeGitHub, fixture, governedSince, healthy, QUIET, reply, rowOf, run, says } = require('./support/governance-summary-fixture.cjs');

const STILL = /^1\. \*\*Question: Still go ahead\?\*\*$/m;
const SETTINGS = /\*\*Question: Fix the drifted GitHub settings\?\*\*/;
const UPDATE = /\*\*Question: Bring the programme file up to date\?\*\*/;

// The settings fix, whose write never reaches GitHub (`gh` could not start).
function settingsRefused(t) {
  const ctx = governedSince(t);
  fakeGitHub(ctx);
  const tries = [];
  ctx.cli = { ...ctx.cli, protectionWriter: (...args) => { tries.push(args); return { ok: false, reason: 'gh-unavailable', untouched: true }; } };
  return { ctx, tries };
}
// The programme file update. GitHub makes its pull request only where `github.made`, and never answers.
function updateRefused(t, ctx = fixture(t, { quiet: true, minToolkit: '0.1.0' })) {
  const github = { made: false, open: null }, tries = [];
  ctx.cli = { ...QUIET, switchTransport: { openProgrammeUpdate: () => github.open, openRefresh: () => null, publishProgrammeUpdate: (...args) => {
    tries.push(args);
    if (github.made) github.open = { number: 12, url: 'https://github.com/toolkit-test-fixture/card/pull/12', behind: 0, base: 'main' };
    throw Object.assign(new Error('busy'), { code: 'GH_TIMED_OUT' });
  } } };
  return { ctx, github, tries };
}

test('red-first: 1B after a yes whose settings fix GitHub refused ends the yes, and nothing more is tried', async t => {
  const { ctx, tries } = settingsRefused(t);
  await run(ctx, ['setup']);
  await answers(ctx, '1A');
  assert.equal(tries.length, 1);
  const no = await answers(ctx, '1B');
  assert.match(no.out, /^GitHub settings: not changed\. Nothing was written; Toolkit asks again next time\.$/m);
  askAgain(ctx);
  assert.match((await run(ctx, ['setup'])).out, SETTINGS, 'asked again');
  assert.equal(tries.length, 1);
});

test('red-first: after a yes that stands, a reply Toolkit cannot place is asked about before the fix is tried again', async t => {
  const { ctx, tries } = settingsRefused(t);
  await run(ctx, ['setup']);
  await reply(ctx, '1A');
  assert.match((await answers(ctx, 'change 1.5')).out, /Nothing was written\./);
  const next = await run(ctx, ['setup']);
  assert.ok(next.out.includes('You said yes to the GitHub settings fix, then: "change 1.5". Nothing was written.'), next.out);
  assert.match(next.out, STILL);
  assert.equal(tries.length, 1);
  await answers(ctx, 'A');
  assert.equal(tries.length, 2);
});

test('red-first: the same for the programme file update, answered 1B or in words', async t => {
  for (const words of ['1B', 'do not update the programme file']) {
    const { ctx, tries } = updateRefused(t);
    assert.match((await run(ctx, ['setup'])).out, UPDATE);
    await reply(ctx, '1A');
    const { out } = await reply(ctx, words);
    assert.match(out, /^Since Toolkit showed it, your yes started writing \(just now\), and Toolkit has no note of what it wrote\./m, 'GitHub never answered');
    assert.match(out, /^Programme file: left as it is now\. Nothing more was written; Toolkit asks again next time\.$/m, words);
    askAgain(ctx);
    assert.match((await run(ctx, ['setup'])).out, UPDATE, words);
    assert.equal(tries.length, 1, words);
  }
});

// The guard against a stray yes holds while another yes stands: it answers no question still open.
test('a plain yes after an answer was used is never taken as a yes to the other question while an earlier yes stands', async t => {
  const { ctx, tries } = updateRefused(t, governedSince(t, { minToolkit: '0.1.0' }));
  const update = ctx.cli.switchTransport;
  const github = fakeGitHub(ctx);
  ctx.cli = { ...ctx.cli, switchTransport: update };
  assert.match((await run(ctx, ['setup'])).out, SETTINGS);
  await reply(ctx, '1A');
  assert.equal(tries.length, 1);
  await reply(ctx, 'change store');
  const stray = await reply(ctx, 'yes');
  assert.match(stray.out, /^Your earlier answer was already used, and this reply changes nothing\. Nothing more was written\.$/m);
  assert.deepEqual([github.writes, tries.length], [[], 1]);
});

test('red-first: a no said in a message that got no ticket is asked about before the next setup acts on the yes', async t => {
  const { ctx, tries } = updateRefused(t);
  await run(ctx, ['setup']);
  await answers(ctx, '1A');
  says(ctx, 'thanks');
  assert.doesNotMatch(says(ctx, 'actually, do not touch the programme file'), /--ticket/);
  askAgain(ctx);
  const next = await run(ctx, ['setup']);
  assert.ok(next.out.includes('then: "thanks" and "actually, do not touch the programme file". Nothing more was written.'), next.out);
  assert.match(next.out, STILL);
  assert.equal(tries.length, 1);
});

test('red-first: the same for the instruction copies cleanup', async t => {
  const ctx = healthy(t);
  const copy = path.join(ctx.repo, 'AGENTS.md');
  fs.writeFileSync(copy, ctx.copy);
  await run(ctx, ['setup']);
  // Another program holds the file, so the cleanup the owner agreed to cannot remove it.
  const refuse = real => (target, ...rest) => { if (path.resolve(String(target)) === path.resolve(copy)) throw Object.assign(new Error('busy'), { code: 'EBUSY' }); return real(target, ...rest); };
  const busy = ['rmSync', 'writeFileSync'].map(name => t.mock.method(fs, name, refuse(fs[name])));
  await reply(ctx, 'clean up copies');
  busy.forEach(mock => mock.mock.restore());
  assert.match((await reply(ctx, 'do not clean up copies')).out, /started writing \(just now\), and Toolkit has no note of what it wrote\.[^]*\nToolkit instruction copies: left as it is now\. Nothing more was written\.$/m);
  askAgain(ctx);
  assert.match(rowOf((await run(ctx, ['setup'])).out, 'Toolkit instruction copies'), /say clean up copies/);
  assert.ok(fs.readFileSync(copy, 'utf8') === ctx.copy, 'still there');
});

test('red-first: the update\'s yes ends once its pull request is seen open, so one the owner closes is not made again unasked', async t => {
  const { ctx, github, tries } = updateRefused(t);
  github.made = true;
  await run(ctx, ['setup']);
  await reply(ctx, '1A');
  askAgain(ctx);
  assert.match((await run(ctx, ['setup'])).out, /pull\/12/);
  github.open = null;
  askAgain(ctx);
  assert.match((await run(ctx, ['setup'])).out, UPDATE);
  assert.equal(tries.length, 1);
});
