'use strict';

// What an answer is told where a yes in another chat came first (#1546 row 220): everything that yes wrote, whatever kind
// of write it was, what GitHub never answered for, and how to undo each. "Nothing was written" is said only where Toolkit's
// own notes prove it. Real prompt check, real commands and real GitHub writers over a fixture GitHub.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const protection = require('../scripts/toolkit-governance-protection.cjs');
const { FILES } = require('../scripts/toolkit-governance-workflows.cjs');
const { userStateDirectory } = require('../scripts/toolkit-user-state.cjs');
const { ALL_RUN, answers, COPIES_MERGED, fakeGitHub, fixture, inChat, otherChat, PLAIN_TEXT, QUIET, run, says } = require('./support/governance-summary-fixture.cjs');
const { agreed, repository, send, STILL, timedOut } = require('./support/governance-later-words-fixture.cjs');

const OTHER = 'session-other';
const YES = 'your yes in another chat or in your own terminal';
const RULESET = 'the "Toolkit: protected default branch" ruleset on the default branch';
const PLAIN_NOTHING = /\bnothing was (?:written|changed|made|turned off)\b|\bNothing changed\b/i;
const above = out => out.split('\n| #')[0];

// The table shown in this chat and in the other one.
async function both(ctx) {
  await run(ctx, ['setup']);
  otherChat(ctx, OTHER);
  await answers(ctx, 'toolkit governance', OTHER);
  return run(inChat(ctx, OTHER), ['setup']);
}
// The other chat's `answer` waits for the owner's word, then this chat's own `answer` is used: what each is told.
async function askedThere(ctx, answer) {
  await both(ctx);
  assert.match((await send(ctx, says(ctx, `${answer} next sprint`, OTHER), answer, OTHER)).out, STILL);
  return (await answers(ctx, answer)).out;
}
const B = async ctx => (await answers(ctx, 'B', OTHER)).out;
// A repository whose programme file is merged with no Dependabot file.
function withoutDependabot(t, more) {
  const ctx = fixture(t, { quiet: true, requiredChecks: ['plain-text'], commitFiles: { ...COPIES_MERGED, '.github/workflows/plain-text.yml': PLAIN_TEXT } });
  const github = fakeGitHub(ctx, more);
  delete ctx.cli.securityFileWriter;
  return { ctx, github };
}
// Toolkit's real protection writer, its `gh` answering as `gh` says: `taken` whether GitHub has the ruleset after it.
function writerOver(ctx, { taken, gh }) {
  const write = ctx.cli.protectionWriter;
  ctx.cli.protectionWriter = (slug, checks, existing) => protection.ghProtectionRulesetWriter(slug, checks, existing, { spawn: () => { if (taken) write(slug, checks, existing); return gh(); } });
}
const answered = (status, text) => () => ({ status, stdout: '', stderr: text });

test('red-first: a file the fix wrote in the working tree is named, with its folder and how to undo it, alone or beside a ruleset', async t => {
  for (const squash of [false, true]) {
    const { ctx } = withoutDependabot(t, { squash });
    await askedThere(ctx, '1A');
    assert.ok(fs.existsSync(path.join(ctx.repo, '.github', 'dependabot.yml')), 'the fix wrote it');
    const out = await B(ctx);
    assert.doesNotMatch(out, PLAIN_NOTHING);
    assert.ok(out.includes('.github/dependabot.yml') && out.includes(ctx.repo), out);
    assert.match(out, /^To undo it: .*in that folder, before (?:it is|they are) committed, delete/m);
    assert.equal(out.includes(RULESET), squash, out);
    assert.equal(/^To undo it: .*then Rulesets/m.test(out), squash, out);
  }
});

test('red-first: a write GitHub took though its answer never came is named, and one that cannot be known is said to be unknown', async t => {
  for (const [name, { taken, gh, blind = false }, told] of [
    ['taken, and it reads back', { taken: true, gh: timedOut }, 'written'],
    ['taken, and it cannot be read back', { taken: true, gh: timedOut, blind: true }, 'unknown'],
    ['no answer, and it does not read back', { taken: false, gh: timedOut }, 'unknown'],
    ['a server error', { taken: false, gh: answered(1, 'gh: Bad Gateway (HTTP 502)') }, 'unknown'],
    ['an answer that is not what GitHub gives', { taken: false, gh: () => ({ status: 0, stdout: '<html>', stderr: '' }) }, 'unknown'],
    ['refused for this account', { taken: false, gh: answered(1, 'gh: Must have admin rights to Repository. (HTTP 403)') }, 'nothing'],
    ['refused as not valid', { taken: false, gh: answered(1, 'gh: Validation Failed (HTTP 422)') }, 'nothing'],
  ]) {
    const { ctx, load } = repository(t);
    writerOver(ctx, { taken, gh: () => { load.busy = blind; return gh(); } });
    const first = await askedThere(ctx, '1A');
    load.busy = false;
    const out = await B(ctx);
    if (told === 'nothing') {
      assert.match(out, /^Not done: nothing was written\.$/m, `${name}\n${out}`);
      assert.match(first, /Nothing was changed on GitHub/, name);
      continue;
    }
    assert.doesNotMatch(out, PLAIN_NOTHING, name);
    assert.doesNotMatch(first, PLAIN_NOTHING, `${name}: in the chat that wrote it`);
    assert.ok(out.includes(RULESET), `${name}\n${out}`);
    if (told === 'written') assert.match(out, new RegExp(`^Not done here, but since Toolkit asked, ${YES} went ahead\\. What was written: `, 'm'), name);
    else assert.match(out, new RegExp(`^Not done here, but since Toolkit asked, ${YES} tried to write .*, and Toolkit cannot tell whether that went through \\(just now\\)\\. Say toolkit governance to see how it stands now\\.$`, 'm'), name);
    assert.match(out, /^To undo it: change it back on GitHub\. Where on GitHub: the repository's Settings, then Rules, then Rulesets/m, name);
  }
});

test('red-first: a yes to Still go ahead? after another chat\'s yes is told what was written and how to undo it', async t => {
  const { ctx, github } = await agreed(t);
  says(ctx, 'thanks');
  assert.match((await run(ctx, ['setup'])).out, STILL);
  assert.match((await run(otherChat(ctx, OTHER), ['setup'])).out, STILL);
  await answers(ctx, 'A');
  assert.equal(github.writes.length, 1);
  const { out } = await answers(ctx, 'A', OTHER);
  assert.match(out, new RegExp(`^Since Toolkit asked, ${YES} went ahead\\. What was written: ${RULESET}, added \\(just now\\)\\.$`, 'm'));
  assert.match(out, /^To undo it: change it back on GitHub\./m);
  assert.equal(github.writes.length, 1);
});

test('red-first: an answer to a table that changed never reads as if nothing was written after it said what was', async t => {
  for (const said of ['1A', '1B', '1A, please']) {
    const { ctx } = repository(t);
    await both(ctx);
    await answers(ctx, '1A');
    const out = above((await answers(ctx, said, OTHER)).out);
    assert.match(out, new RegExp(`^Since Toolkit showed it, ${YES} went ahead\\. What was written: ${RULESET}`, 'm'));
    assert.match(out, /so the answer was not used and nothing more was written\./);
    assert.doesNotMatch(out, PLAIN_NOTHING, said);
  }
});

test('red-first: where that write could not be noted, an answer to the table says Toolkit cannot tell', async t => {
  const { ctx, github } = repository(t);
  await both(ctx);
  // The file of the notes is held by another program while the first chat's yes writes.
  const append = fs.appendFileSync;
  fs.appendFileSync = (file, ...rest) => { if (path.basename(String(file)).startsWith('wrote-')) throw Object.assign(new Error('EBUSY'), { code: 'EBUSY' }); return append(file, ...rest); };
  try { await answers(ctx, '1A'); } finally { fs.appendFileSync = append; }
  assert.equal(github.writes.length, 1);
  assert.ok(fs.existsSync(userStateDirectory(ctx.registryOptions)));
  const out = above((await answers(ctx, '1A', OTHER)).out);
  assert.match(out, /^Since Toolkit showed it, Toolkit cannot tell whether a yes of yours elsewhere wrote anything\. Say toolkit governance to see how it stands now\.$/m);
  assert.doesNotMatch(out, PLAIN_NOTHING);
});

test('red-first: a workflow Toolkit switched back on is undone where GitHub switches it off', async t => {
  for (const gh of ['answered', 'timed out']) {
    const { ctx } = repository(t);
    let on = false;
    ctx.cli = { ...ctx.cli, protectionReader: ctx.cli.protectionReader,
      workflowReader: () => ({ ...ALL_RUN(), workflows: ALL_RUN().workflows.map(entry => (entry.path === FILES.programmeSweep && !on ? { ...entry, state: 'disabled_manually' } : entry)) }),
      workflowWriter: () => { on = true; return gh === 'answered' ? { ok: true } : { ok: false, reason: 'gh-unavailable' }; } };
    await askedThere(ctx, '1A');
    const out = await B(ctx);
    assert.match(out, /What was written: .*the programme sweep workflow, switched on/, gh);
    assert.match(out, /^To undo it: .*Actions tab.*Disable workflow/m, gh);
  }
});

test('red-first: what a yes to one item wrote is told to an answer to another, which is then still used', async t => {
  const ctx = fixture(t, { quiet: true }), pull = { number: 21, url: 'https://github.com/toolkit-test-fixture/card/pull/21' };
  ctx.cli = { ...QUIET, switchTransport: { openProgrammeUpdate: () => null, openRefresh: () => null, publishSwitch: () => pull } };
  await both(ctx);
  await answers(ctx, 'task auto-merge on');
  const out = above((await answers(ctx, 'change store', OTHER)).out);
  assert.match(out, new RegExp(`^Since Toolkit showed it, ${YES} went ahead\\. What was written: a pull request that sets auto-merge on, https://github\\.com/toolkit-test-fixture/card/pull/21 \\(just now\\)\\.$`, 'm'));
  assert.match(out, /^A new evidence store is set up with the controller\. Nothing more changed here\.$/m);
});

test('red-first: a yes that stands after a write with no clear answer is asked about with that write said to be unknown', async t => {
  const { ctx } = repository(t);
  writerOver(ctx, { taken: false, gh: timedOut });
  await run(ctx, ['setup']);
  await answers(ctx, '1A');
  says(ctx, 'thanks');
  const { out } = await run(ctx, ['setup']);
  assert.match(out, new RegExp(`^Since you said yes, your yes tried to write ${RULESET}, and Toolkit cannot tell whether that went through \\(just now\\)\\.`, 'm'));
  assert.match(out, /^You said yes to the GitHub settings fix, then: "thanks"\. Nothing more was written\.$/m);
  assert.match(out, STILL);
});

test('control: an answer after a yes that wrote nothing, and one with no yes elsewhere, say nothing was written', async t => {
  const { ctx, github } = repository(t);
  await both(ctx);
  const out = above((await answers(ctx, '1B', OTHER)).out);
  assert.match(out, /^GitHub settings: not changed\. Nothing was written; Toolkit asks again next time\.$/m);
  assert.doesNotMatch(out, /Since Toolkit/);
  assert.deepEqual(github.writes, []);
});
