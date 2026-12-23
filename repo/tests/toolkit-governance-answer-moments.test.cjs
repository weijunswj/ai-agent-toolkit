'use strict';

// When a question about an owner's answer has to stay open, and when not (#1546 rows 186, 190 to 193 and 220): a tap, the
// order things were said in, a read that fails, a question not answered yet, a folder nothing can be saved in, and a yes
// in another chat. Real prompt check, real commands, a fixture GitHub that records every write. What the words of an
// answer mean is toolkit-governance-owner-phrases.test.cjs's.

const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const { userStateDirectory } = require('../scripts/toolkit-user-state.cjs');
const { QUIET, answers, askAgain, fixture, inChat, otherChat, run, says, SESSION } = require('./support/governance-summary-fixture.cjs');
const { agreed, quoted, removeChat, repository, send, STILL } = require('./support/governance-later-words-fixture.cjs');
const { runProbe } = require('./support/probe-runner.cjs');

// ---- row 191: a tap ----

test('red-first: a tap on "C. Keep all on" is that answer alone; words typed into the card\'s box are not', async t => {
  for (const [picked, sent, writes] of [['C. Keep all on', 'C', 1], ['Keep all on', 'C', 1], ['C. Keep all on, and leave my GitHub settings', 'C', 0]]) {
    const { ctx, github } = await agreed(t);
    await removeChat(t, ctx, undefined, { tap: true })(picked, sent);
    const { out } = await run(ctx, ['setup']);
    assert.equal(github.writes.length, writes, picked);
    assert.equal(STILL.test(out), !writes, out);
  }
});

// ---- row 190: the order things were said in ----

test('red-first: words said before the 1A are never quoted as said after it, however late the other chat\'s command runs', async t => {
  for (const words of ['C, and wait with the settings', 'C, and leave that one as it is']) {
    const { ctx, github } = repository(t);
    await run(ctx, ['setup']);
    let context = null;
    await removeChat(t, ctx)(words, 'C', () => { context = says(ctx, '1A'); });
    const { out } = await send(ctx, context, '1A');
    assert.doesNotMatch(out, STILL, out);
    assert.equal(github.writes.length, 1, words);
  }
  // Control: the same said after the 1A is asked about.
  const { ctx, github } = repository(t);
  await run(ctx, ['setup']);
  const context = says(ctx, '1A');
  await removeChat(t, ctx)('C, and leave that one as it is', 'C');
  assert.ok((await send(ctx, context, '1A')).out.includes(quoted('1A', 'C, and leave that one as it is')));
  assert.deepEqual(github.writes, []);
});

// ---- row 192: a read that fails while the question is open ----

test('red-first: a failed read while the question is open, or after an answer that says more, says Toolkit will ask, and then it does', async t => {
  for (const asked of [true, false]) {
    const { ctx, github, load } = repository(t);
    await run(ctx, ['setup']);
    const context = says(ctx, asked ? '1A' : '1A, but leave the rulesets as they are');
    let held;
    if (asked) {
      says(ctx, 'thanks');
      assert.match((await send(ctx, context, '1A')).out, STILL);
      load.busy = true;
      held = await run(ctx, ['setup']);
    } else {
      load.busy = true;
      held = await send(ctx, context, '1A');
    }
    assert.match(held.out, /^Your answer is (?:still )?kept, not used yet: /m);
    assert.match(held.out, /^Once the read works, Toolkit asks you whether it still goes ahead, and writes nothing before you say yes\./m);
    assert.doesNotMatch(held.out, /by itself once|uses the kept answer/);
    load.busy = false;
    assert.match((await run(ctx, ['setup'])).out, STILL);
    assert.deepEqual(github.writes, []);
  }
  // Control: a plain 1A is still used by itself, and so is one the owner said yes to.
  for (const confirmed of [false, true]) {
    const { ctx, github, load } = repository(t);
    await run(ctx, ['setup']);
    if (confirmed) await send(ctx, says(ctx, '1A, but leave the rulesets as they are'), '1A');
    load.busy = true;
    assert.match((await answers(ctx, confirmed ? 'A' : '1A')).out, /^Toolkit uses it by itself once the read works/m);
    load.busy = false;
    assert.doesNotMatch((await run(ctx, ['setup'])).out, STILL);
    assert.equal(github.writes.length, 1);
  }
});

// ---- row 193: a question stays open until it is answered ----

// Runs `work` while Toolkit cannot read its record of the owner's words.
async function unread(ctx, work) {
  const folder = path.join(userStateDirectory(ctx.registryOptions), 'governance-owner-words');
  const files = fs.readdirSync(folder).filter(name => name.startsWith('said-')).map(name => path.join(folder, name));
  for (const file of files) { fs.renameSync(file, `${file}.kept`); fs.mkdirSync(file); }
  try { return await work(); } finally { for (const file of files) { fs.rmSync(file, { recursive: true }); fs.renameSync(`${file}.kept`, file); } }
}
test('red-first: a yes that stands and was asked about waits for the owner\'s word, in this chat and in any other', async t => {
  const { ctx, github } = await agreed(t);
  const first = await unread(ctx, () => run(ctx, ['setup']));
  assert.match(first.out, /^You said yes to the GitHub settings fix, and Toolkit cannot tell whether you wrote more since\. Nothing was written\.$/m);
  assert.match(first.out, STILL);
  assert.match((await run(ctx, ['setup'])).out, STILL);
  assert.match((await run(otherChat(ctx, 'session-other'), ['setup'])).out, STILL);
  assert.deepEqual(github.writes, []);
  assert.doesNotMatch((await answers(ctx, 'A')).out, STILL);
  assert.equal(github.writes.length, 1);
});

// ---- row 186: nothing in Toolkit's own folder can be changed ----

// Whether `file` can still be changed: a folder by a new file in it (`made` keeps one that cannot be removed again), a file
// by being opened to add to it.
function changeable(file, made) {
  const stat = fs.statSync(file, { throwIfNoEntry: false });
  if (!stat) return false;
  const probe = stat.isDirectory() ? path.join(file, `try-${crypto.randomUUID()}`) : file;
  try { fs.closeSync(fs.openSync(probe, 'a')); } catch { return false; }
  if (probe !== file) try { fs.rmSync(probe); } catch { made.push(probe); }
  return true;
}
// Locks `folder` and all in it against writes and deletes, for real; gives what unlocks it. On Windows CI a folder in there
// still took new files right after the lock was set, so it is set on each file and folder, until all of them hold.
function lock(folder) {
  const all = fs.readdirSync(folder, { recursive: true, withFileTypes: true }).map(entry => path.join(entry.parentPath, entry.name));
  if (process.platform === 'win32') {
    const icacls = (file, ...args) => { const done = runProbe({ file: 'icacls', args: [file, ...args] }, { timeoutMs: 60000, maxPrograms: 4 }); assert.equal(done.status, 0, done.stderr || done.stdout); return done.stdout; };
    const made = [];
    const unlock = () => { icacls(folder, '/remove:d', '*S-1-1-0', '/T'); for (const probe of made) fs.rmSync(probe, { force: true }); };
    let open = [folder, ...all];
    for (let tries = 0; open.length && tries < 5; tries += 1) {
      icacls(folder, '/deny', '*S-1-1-0:(OI)(CI)(WD,AD,WEA,WA,DE,DC)', '/T');
      open = [folder, ...all].filter(file => changeable(file, made));
    }
    if (open.length) {
      const rights = icacls(open[0]);
      unlock();
      assert.fail(`${open.length} of ${all.length + 1} files and folders can still be changed, the first with these rights: ${rights}`);
    }
    return unlock;
  }
  const modes = [folder, ...all].map(file => [file, fs.statSync(file).mode]);
  for (const [file, mode] of modes.toReversed()) fs.chmodSync(file, mode & 0o555);
  return () => { for (const [file, mode] of modes) fs.chmodSync(file, mode); };
}
test('red-first: where nothing in the user-state folder can be changed, a yes that stands is asked about, never used', async t => {
  const { ctx, github } = await agreed(t), folder = userStateDirectory(ctx.registryOptions);
  const unlock = lock(folder);
  try {
    assert.throws(() => fs.writeFileSync(path.join(folder, 'try'), ''), 'the folder is locked');
    says(ctx, 'cancel that', SESSION);
    const { out } = await run(ctx, ['setup']);
    assert.deepEqual(github.writes, []);
    assert.match(out, /^Since you said yes, Toolkit cannot tell whether a yes of yours elsewhere wrote anything\. Say toolkit governance to see how it stands now\.\n\nYou said yes to the GitHub settings fix, and Toolkit cannot tell whether you wrote more since\. Nothing more was written\./m, 'not said as nothing written: the notes cannot be read');
  } finally { unlock(); }
});

// ---- row 220: after that folder can be written again ----

// The owner's `words` while nothing in Toolkit's folder can be changed; `ran` is setup run meanwhile.
async function whileLocked(ctx, words, ran) {
  const unlock = lock(userStateDirectory(ctx.registryOptions));
  try {
    if (words) says(ctx, words);
    if (ran) await run(ctx, ['setup']);
  } finally { unlock(); }
}
test('red-first: words said while nothing could be saved are not lost: the first setup after it asks once more before it writes', async t => {
  for (const ran of [false, true]) {
    const { ctx, github } = await agreed(t);
    await whileLocked(ctx, 'cancel that', ran);
    const { out } = await run(ctx, ['setup']);
    assert.deepEqual(github.writes, [], out);
    assert.match(out, /^Since you said yes, Toolkit cannot tell whether a yes of yours elsewhere wrote anything\. Say toolkit governance to see how it stands now\.\n\nYou said yes to the GitHub settings fix, and Toolkit cannot tell whether you wrote more since\. Nothing more was written\.$/m);
    assert.match(out, STILL);
    assert.doesNotMatch((await answers(ctx, 'A')).out, STILL, 'asked once');
    assert.equal(github.writes.length, 1);
  }
  // The same for an answer kept for a read that failed.
  const { ctx, github, load } = repository(t);
  await run(ctx, ['setup']);
  load.busy = true;
  await answers(ctx, '1A');
  await whileLocked(ctx, 'cancel that', false);
  load.busy = false;
  assert.match((await run(ctx, ['setup'])).out, STILL);
  assert.deepEqual(github.writes, []);
});

test('control: a yes that stands is used at once after a time in which nothing was said, and an answer given after it is not asked about', async t => {
  const quiet = await agreed(t);
  await whileLocked(quiet.ctx, null, false);
  assert.doesNotMatch((await run(quiet.ctx, ['setup'])).out, STILL);
  assert.equal(quiet.github.writes.length, 1);
  const { ctx, github } = repository(t);
  await run(ctx, ['setup']);
  await whileLocked(ctx, 'morning', false);
  assert.doesNotMatch((await answers(ctx, '1A')).out, STILL);
  assert.equal(github.writes.length, 1);
});

// ---- row 220: an answer after another chat's yes ----

const OTHER = 'session-other';
const DONE = /^Not done here, but since Toolkit asked, your yes in another chat or in your own terminal went ahead\. What was written: the "Toolkit: protected default branch" ruleset on the default branch, added \(just now\)\.$/m;
const UNDO = /^To undo it: change it back on GitHub\. Where on GitHub: the repository's Settings, then Rules, then Rulesets/m;
test('red-first: a B after the A in another chat says what was already written and how to undo it', async t => {
  const { ctx, github } = await agreed(t);
  says(ctx, 'thanks');
  assert.match((await run(ctx, ['setup'])).out, STILL);
  assert.match((await run(otherChat(ctx, OTHER), ['setup'])).out, STILL);
  await answers(ctx, 'A');
  assert.equal(github.writes.length, 1);
  const { out } = await answers(ctx, 'B', OTHER);
  assert.match(out, DONE);
  assert.match(out, UNDO);
  assert.doesNotMatch(out, /nothing was written/i);
  assert.equal(github.writes.length, 1);
});

test('red-first: the same for a 1A or a 1B to the table another chat already answered', async t => {
  for (const said of ['1A', '1B']) {
    const { ctx, github } = repository(t);
    await run(ctx, ['setup']);
    otherChat(ctx, OTHER);
    await answers(ctx, 'toolkit governance', OTHER);
    await run(inChat(ctx, OTHER), ['setup']);
    await answers(ctx, '1A');
    assert.equal(github.writes.length, 1);
    const { out } = await answers(ctx, said, OTHER);
    assert.match(out, /^Since Toolkit showed it, your yes in another chat or in your own terminal went ahead\. What was written: the "Toolkit: protected default branch" ruleset/m);
    assert.match(out, UNDO);
    assert.equal(github.writes.length, 1);
  }
});

test('red-first: a pull request another chat prepared is named, with how to undo it', async t => {
  const ctx = fixture(t, { quiet: true, minToolkit: '0.1.0' }), pull = { number: 12, url: 'https://github.com/toolkit-test-fixture/card/pull/12' };
  ctx.cli = { ...QUIET, switchTransport: { openProgrammeUpdate: () => null, openRefresh: () => null, publishProgrammeUpdate: () => pull } };
  await run(ctx, ['setup']);
  otherChat(ctx, OTHER);
  await answers(ctx, 'toolkit governance', OTHER);
  await run(inChat(ctx, OTHER), ['setup']);
  assert.match((await send(ctx, says(ctx, '1A next sprint', OTHER), '1A', OTHER)).out, STILL);
  await answers(ctx, '1A');
  const { out } = await answers(ctx, 'B', OTHER);
  assert.match(out, /What was written: a pull request for the programme file update, https:\/\/github\.com\/toolkit-test-fixture\/card\/pull\/12 \(just now\)\.$/m);
  assert.match(out, /^To undo it: close that pull request without merging it\.$/m);
});

test('control: a B with nothing written elsewhere says nothing was written, also after an earlier yes was done', async t => {
  const { ctx, github } = await agreed(t);
  await run(ctx, ['setup']);
  assert.equal(github.writes.length, 1);
  github.own = null;
  askAgain(ctx);
  await run(ctx, ['setup']);
  assert.match((await send(ctx, says(ctx, '1A, but wait'), '1A')).out, STILL);
  assert.match((await answers(ctx, 'B')).out, /^Not done: nothing was written\.$/m);
});
