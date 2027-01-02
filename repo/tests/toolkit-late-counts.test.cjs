'use strict';

// A read of GitHub stopped at any time limit is a late one, whichever limit stopped it, and the same merge is run again
// (#1807 row 220); one GitHub refused asks the owner as before. Red before: a read stopped at its own 30 seconds, with time
// left for the call, showed the merge card at once and named GitHub. What counts as the second late try is in
// toolkit-late-counts-row.test.cjs, and the shape of a row in support/late-tries.cjs.
const assert = require('node:assert/strict');
const test = require('node:test');
const { GitFacts, OutOfTime } = require('../scripts/toolkit-owner-ask.cjs');
const { readSignedIn } = require('../../skills/github-program-reconciler/scripts/own-account.cjs');
const { commit, lone, scene, clean } = require('./support/train-owner-scene.cjs');
const { NEWEST } = require('./support/own-account-github.cjs');
const { AT, SLOW, fresh, run, train } = require('./support/late-tries.cjs');

test.after(clean);

const MEMBERS = /^graphql$/, LOGIN = /^user$/, WRITER = /\/collaborators\//, CARRY = /\/compare\//;
// A review of #2 by an account whose right to write here is asked for.
const stranger = () => { const s = train(); s.comments[2] = [{ ...s.verdict(2, 'NORMAL'), authorAssociation: 'NONE' }]; s.permission = { status: 200, json: { permission: 'write', user: { login: s.reviewer } } }; return s; };
// Under an always-ask list: a train, and one alone whose newest commit came after its review.
const listed = () => { const s = fresh(scene('stacked')); s.reviewer = s.user; return s; };
const moved = () => { const s = fresh(lone({ files: { 'b.js': 'x\n' } })); s.head = commit(s.f, s.head, { 'b.js': 'y\n' }); s.open = [{ number: 50, headRefOid: s.head }]; return s; };

run({
  'a read stopped at its own limit is late (toolkit-owner-ask.cjs readWithin)': [
    ['the default branch', train, [AT(NEWEST), AT(NEWEST)], 'again card', 'card card'],
    ['GitHub refuses the default branch', train, [{ fails: NEWEST }], 'card', 'card'],
    ['gh is not signed in when it is read', train, [{ out: NEWEST }], 'card', 'card'],
    ['the members', train, [AT(MEMBERS), AT(MEMBERS)], 'again card', 'card card'],
    ['GitHub refuses the members', train, [{ fails: MEMBERS }], 'card', 'card'],
    ['the members are slow once, and refused on the next try', train, [AT(MEMBERS), { fails: MEMBERS }], 'again card', 'card card'],
    ['the members of a train whose table names a RISKY one', () => fresh(scene('risky')), [AT(MEMBERS)], 'card', 'card'],
    ['whether a reviewer can write here', stranger, [AT(WRITER), AT(WRITER)], 'again card', 'card card'],
    ['GitHub refuses whether a reviewer can write here', stranger, [{ fails: WRITER }], 'card', 'card'],
  ],
  'a login stopped at its own limit is late (own-account.cjs outOfTime)': [
    ['the login', train, [AT(LOGIN), AT(LOGIN)], 'again card', 'card card'],
    ['gh is not signed in', train, [{ out: LOGIN }], 'card', 'card'],
    ['the login, beside a description with no UAT line', () => Object.assign(train(), { body: 'Merge train.\n' }), [AT(LOGIN)], 'card', 'card'],
    ['the login, and GitHub refuses the members', train, [{ ...AT(LOGIN), fails: MEMBERS }], 'card', 'card'],
    ['the login, and a try that reads it', train, [AT(LOGIN), {}, AT(LOGIN)], 'again goes again', 'card goes card'],
  ],
  'the same under an always-ask list (toolkit-owner-ask.cjs PullAsk)': [
    ['the members', listed, [AT(MEMBERS), AT(MEMBERS)], 'again card', 'card card'],
    ['the login', listed, [AT(LOGIN)], 'again', 'card'],
    ['GitHub refuses the members', listed, [{ fails: MEMBERS }], 'card', 'card'],
    ['what changed since its review', moved, [AT(CARRY)], 'again', 'card'],
    ['GitHub refuses what changed since its review', moved, [{ fails: CARRY }], 'card', 'card'],
  ],
});

test('git and the login stopped at a limit say so too', () => {
  const git = new GitFacts({ cwd: '.', run: () => ({ status: null, stdout: '', error: SLOW }) });
  assert.throws(() => git.changes('a'.repeat(40), 'b'.repeat(40)), OutOfTime);
  const answers = { 'merge-base': { status: 0, stdout: `${'c'.repeat(40)}\n${'d'.repeat(40)}\n` } };
  const merged = new GitFacts({ cwd: '.', run: (_, args) => answers[args[1]] || { status: null, stdout: '', error: SLOW } });
  assert.throws(() => merged.changes('a'.repeat(40), 'b'.repeat(40)), OutOfTime, 'the merge of two bases');
  assert.match(readSignedIn({ run: () => ({ status: null, error: SLOW }) }).reason, /ran out of its own time/);
  assert.match(readSignedIn({ run: () => ({ status: 1 }) }).reason, /did not answer/);
});
