'use strict';

// PR 2205 G2 M1: an owner's yes stands until its fix is done, so a run GitHub refused is tried again by the next
// setup. Their later no was refused ("What Toolkit showed has changed"), because the yes had taken its question out
// of the table, and the fix was tried again. A no now ends the yes for each kind it can stand for, and words Toolkit
// cannot place end it too: the owner is asked again. And L1: a yes to the programme file update ends once its pull
// request is seen open, also where GitHub's answer to making it was lost.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const { answers, askAgain, fakeGitHub, fixture, governedSince, healthy, QUIET, reply, rowOf, run, says } = require('./support/governance-summary-fixture.cjs');

const SETTINGS = /\*\*Question: Fix the drifted GitHub settings\?\*\*/;
const UPDATE = /\*\*Question: Bring the programme file up to date\?\*\*/;

// The settings fix, with GitHub refusing the write.
function settingsRefused(t) {
  const ctx = governedSince(t);
  fakeGitHub(ctx);
  const tries = [];
  ctx.cli = { ...ctx.cli, protectionWriter: (...args) => { tries.push(args); return { ok: false, reason: 'server-error' }; } };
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

test('red-first: after a yes that stands, words Toolkit cannot place end it: the table is shown with the question again', async t => {
  const { ctx, tries } = settingsRefused(t);
  await run(ctx, ['setup']);
  await reply(ctx, '1A');
  const said = await reply(ctx, 'change 1.5');
  assert.match(said.out, /Your earlier yes no longer stands, and nothing was written\. Here it is as it stands now:$/m);
  assert.match(said.out, SETTINGS);
  askAgain(ctx);
  assert.match((await run(ctx, ['setup'])).out, SETTINGS);
  assert.equal(tries.length, 1);
  // A yes to that table is a new yes.
  await reply(ctx, '1A');
  assert.equal(tries.length, 2);
});

test('red-first: the same for the programme file update, answered 1B or in words', async t => {
  for (const words of ['1B', 'do not update the programme file']) {
    const { ctx, tries } = updateRefused(t);
    assert.match((await run(ctx, ['setup'])).out, UPDATE);
    await reply(ctx, '1A');
    assert.match((await reply(ctx, words)).out, /^Programme file: not updated\. Nothing was written; Toolkit asks again next time\.$/m, words);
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
  assert.match(stray.out, /^This was not read as an answer\. Your earlier yes no longer stands, and nothing was written\./m);
  assert.match(stray.out, UPDATE);
  assert.deepEqual([github.writes, tries.length], [[], 1]);
});

test('red-first: a no said in a message that got no ticket ends the yes before the next setup acts on it; other work does not', async t => {
  const { ctx, tries } = updateRefused(t);
  await run(ctx, ['setup']);
  await answers(ctx, '1A');
  says(ctx, 'carry on with the build');
  await run(ctx, ['setup']);
  assert.equal(tries.length, 2, 'the yes stands through other work');
  says(ctx, 'thanks');
  assert.doesNotMatch(says(ctx, 'actually, do not touch the programme file'), /--ticket/);
  askAgain(ctx);
  assert.match((await run(ctx, ['setup'])).out, UPDATE);
  assert.equal(tries.length, 2);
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
  assert.match((await reply(ctx, 'do not clean up copies')).out, /^Toolkit instruction copies: not removed\. Nothing was written\.$/m);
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
