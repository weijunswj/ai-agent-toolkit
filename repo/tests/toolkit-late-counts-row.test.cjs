'use strict';

// Which late try of a merge counts as the second, and what a late train is told (#1807 row 220): a try that was not late
// ends the row, a try nobody could note counts as the second, and a train is told only what helps a train. Red before: two
// late tries with a good one between them brought the merge card, a try that could not be noted never brought it, and a
// late train was sent to `find`, which skips trains. The shape of a row is in support/late-tries.cjs.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const hold = require('../scripts/toolkit-merge-hold.cjs');
const { GitHubFacts } = require('../scripts/toolkit-merge-train-finder.cjs');
const { LateTries } = require('../scripts/toolkit-landing-reads.cjs');
const { LoneLanding } = require('../scripts/toolkit-lone-landing.cjs');
const { lone, scene, clean } = require('./support/train-owner-scene.cjs');
const { facts, pagedGh } = require('./support/landing-facts.cjs');
const { AT, SLOW, attempt, fresh, kind, noFolder, notes, run, train } = require('./support/late-tries.cjs');

test.after(clean);

const MEMBERS = /^graphql$/, LATE_MAIN = { left: 500 };
run({
  'a try that was not late ends the row (toolkit-merge-hold.cjs judge)': [
    ['late at the default branch, in time, late there', train, [LATE_MAIN, {}, LATE_MAIN], 'again goes again', 'card goes card'],
    ['the same twice in a row', train, [LATE_MAIN, LATE_MAIN], 'again card', 'card card'],
    ['twice in a row, the second from another chat', train, [LATE_MAIN, { ...LATE_MAIN, session: 'another' }], 'again card', 'card card'],
    ['the default branch read and the members late between them', train, [LATE_MAIN, AT(MEMBERS), LATE_MAIN], 'again again again', 'card card card'],
    ['the members late, then the default branch, then the members', train, [AT(MEMBERS), LATE_MAIN, AT(MEMBERS)], 'again again card', 'card card card'],
  ],
  'a try nobody could note counts as the second (toolkit-landing-reads.cjs LateTries.late)': [
    ['late at the members', noFolder, [AT(MEMBERS)], 'card', 'card'],
    ['late at the default branch', noFolder, [LATE_MAIN], 'card', 'card'],
    ['in time', noFolder, [{}], 'goes', 'goes'],
    ['a train that lands RISKY work, in time', () => noFolder(scene('risky')), [{}], 'card', 'card'],
  ],
});

test('a note that is there but cannot be read or written again counts as the second', () => {
  const s = train(), late = () => LateTries.of({ repository: 'example/repo', pr: 50, sha: s.head }, 'owner', s.f.opts.registryOptions).late().twice;
  assert.equal(late(), false);
  const folder = path.join(notes(s), 'landing-questions'), [note] = fs.readdirSync(folder).map(name => path.join(folder, name));
  fs.rmSync(note);
  fs.mkdirSync(note);
  assert.equal(late(), true);
  fresh(s);
  assert.equal(late(), false);
});

// The lone landing check as the hook asks it, over a gh that answers from `live` unless `late`.
function landing(s, live, { late = false, deadline } = {}) {
  const gh = pagedGh(live), { registryOptions } = s.f.opts;
  const spawn = (file, args) => {
    const stdout = late ? '' : gh(args);
    if (late) return { status: null, stdout, stderr: '', error: SLOW };
    return stdout === null ? { status: 1, stdout: '', stderr: 'gh: Not Found (HTTP 404)' } : { status: 0, stdout, stderr: '' };
  };
  return merge => {
    const asked = { repository: merge.repository, pr: merge.pr, head: merge.sha };
    return new LoneLanding({ cwd: s.f.repo, registryOptions, deadline, landing: asked, facts: (repository, own) => new GitHubFacts(repository, { batch: true, keepIn: registryOptions, landing: asked, own, spawn }) }).merge(merge.repository, merge.pr);
  };
}
const FIND = /find --pr|small read/, WAY = /twice in a row.*then run this merge again; or the owner can merge #50 with GitHub's own Merge button/;
test('a late train is told only what helps a train (toolkit-lone-landing.cjs #unread)', async t => {
  const s = fresh(train());
  const live = facts(s.f, { trains: [{ pr: 50, branch: 'toolkit-train/one', members: [1, 2] }], waiting: [6], heads: { ...s.heads, 50: s.head }, main_head: s.base });
  const late = landing(s, live, { late: true });
  await t.test('late once, twice and a third time, and then in time', t => {
    const said = [late, late, late, landing(s, live)].map(check => attempt(t, s, { landing: check }));
    if (process.env.SHOW) return console.log(said.join('\n'));
    for (const text of said) assert.doesNotMatch(String(text), FIND);
    assert.equal(kind(said[0]), 'again');
    for (const text of said.slice(1, 3)) assert.match(text, WAY);
    assert.equal(said[3], null);
    return undefined;
  });
  await t.test('where git had no time left to say whether it is a train', t => {
    const none = landing(s, live, { late: true, deadline: 0 });
    for (const text of [none, none].map(check => attempt(t, s, { landing: check }))) { assert.ok(text); assert.doesNotMatch(text, FIND); }
  });
  await t.test('one this folder does not have', t => {
    const head = s.head;
    s.head = 'e'.repeat(40);
    try { for (const text of [late, late].map(check => check({ repository: 'example/repo', pr: 50, sha: s.head }))) assert.doesNotMatch(text, FIND); } finally { s.head = head; }
  });
  // A yes at this head does not stand in for a read that ran out of time: it is kept, and lands the train once all was read.
  await t.test('one the owner approved at this head is still refused while the read is late', t => {
    const asks = fresh(scene('risky')), { registryOptions } = asks.f.opts;
    const open = facts(asks.f, { trains: [{ pr: 50, branch: 'toolkit-train/one', members: [1, 2] }], waiting: [6], heads: { ...asks.heads, 50: asks.head }, main_head: asks.base });
    const slow = landing(asks, open, { late: true }), approvals = () => new hold.MergeApprovals({ registryOptions });
    approvals().add([{ repository: 'example/repo', pr: 50, sha: asks.head, session: 'late-counts' }]);
    const said = [slow, slow, slow].map(check => attempt(t, asks, { landing: check }));
    assert.equal(kind(said[0]), 'again');
    for (const text of said.slice(1)) assert.match(text, WAY);
    for (const text of said) assert.doesNotMatch(text, FIND);
    assert.ok(approvals().find('example/repo', 50), 'the approval is kept');
    assert.equal(attempt(t, asks, { landing: landing(asks, open) }), null, 'read in time, it lands');
    assert.equal(kind(attempt(t, asks, { landing: landing(asks, open) })), 'card', 'one approval is one merge');
  });
  await t.test('one that is no train still gets the way that helps it', t => {
    const one = fresh(lone({ value: null, files: { 'b.js': 'x\n' } }));
    const alone = landing(one, facts(one.f, { ready: [50], waiting: [6], heads: { 50: one.head }, main_head: one.main }), { late: true });
    const said = [alone, alone].map(check => attempt(t, one, { landing: check }));
    assert.equal(kind(said[0]), 'again');
    assert.match(said[1], /find --pr 50.*, alone; where it says to merge #50 alone, this merge needs only one small read for 10 minutes; or the owner can merge #50 with GitHub's own Merge button/);
  });
});
