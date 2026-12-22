'use strict';

// Work merged into a branch by hand waits for the owner like a merge train when it lands RISKY work, and
// lands with no card when reviews cover it: a bundle with no boarding commits or table, a train wrapped in one
// more merge, members read through REST where GitHub refuses GraphQL, and a member with two merge bases. Kept
// apart from toolkit-train-owner.test.cjs so each file stays within its time budget; both share the trains of
// support/train-owner-scene.cjs.

const assert = require('node:assert/strict');
const test = require('node:test');

const { scene, commit, merge, waits, lands, BUNDLE, at, clean } = require('./support/train-owner-scene.cjs');

test.after(clean);

// PR 2168 G2 L1. Red before: both landed with no card, having neither boarding commits nor a member table.
test('a RISKY pull request merged by hand into a plain branch asks, named', () => {
  const s = scene('risky');
  const { f } = s;
  const bundle = merge(f, commit(f, 'main', { 'e.txt': 'tidy\n' }), s.heads[2]);
  waits(at(s, bundle, [1, 2]), new RegExp(`example/repo#50 ${BUNDLE} that lands RISKY #2, and a RISKY pull request waits for the owner, so this merge needs the user's typed approval`));
  // Closed meanwhile, GitHub no longer lists it: the merge itself is named.
  waits(at(s, bundle, [1]), new RegExp(`${BUNDLE} that holds changes no member's review covers \\(commit ${bundle.slice(0, 7)} merges ${s.heads[2].slice(0, 7)}, which is no member, no open pull request and not on the default branch\\)`));
  // GitHub not answering never passes it.
  s.github = 502;
  waits(s, new RegExp(`${BUNDLE}, but Toolkit could not tell whether it lands a RISKY pull request \\(GitHub did not answer the read of its members\\)`));
});

test('a real train wrapped in one more merge, its table removed, asks', () => {
  const s = scene('risky');
  const { f } = s;
  const wrapped = merge(f, commit(f, 'main', {}), s.built);
  waits(at(s, wrapped, [1, 2]), new RegExp(`example/repo#50 ${BUNDLE} that lands RISKY #2 and holds changes no member's review covers \\(commit ${wrapped.slice(0, 7)} merges ${s.built.slice(0, 7)}, `));
  waits(at(s, wrapped, []), new RegExp(`commit ${wrapped.slice(0, 7)} merges ${s.built.slice(0, 7)}, `));
});

// PR 2179 G2 M1, the same rule for the members. Red before: they were read through GraphQL only, so where GitHub
// refuses that API (a cloud session, a spent limit) every train and every branch with work merged into it by hand
// waited for the owner, and running the merge again did not help.
test('where GitHub refuses GraphQL, the members are read through REST: reviewed work lands and RISKY work still asks', () => {
  const normal = Object.assign(scene('normal'), { github: 403, rest: true });
  lands(normal, 'a NORMAL train');
  lands(at(normal, merge(normal.f, commit(normal.f, 'main', { 'e.txt': 'tidy\n' }), normal.heads[1]), [1, 2]), 'a reviewed NORMAL pull request merged in by hand');
  const risky = Object.assign(scene('risky'), { github: 403, rest: true });
  waits(risky, /example\/repo#50 is a merge train that lands RISKY #2, and a RISKY pull request waits for the owner/);
  // #1's files are not RISKY: only its verdict, read through REST, says it is.
  risky.tiers[1] = 'RISKY';
  waits(risky, /lands RISKY #1, #2, and a RISKY pull request waits for the owner/);
  // A member with more comments than one page is not read in full.
  risky.comments[1] = Array.from({ length: 101 }, () => risky.verdict(1, 'NORMAL'));
  waits(risky, /could not read all of it \(the review comments of #1 could not be read in full\)/);
});

// #1807 row 71 (PR 2179 G2 L4). Red before: GitHub's "not found" for #2 was taken as GraphQL refused, REST then
// read the issue's comments as #2's verdict, and the train landed; so it did where GitHub refuses GraphQL.
test('a member number that is an issue, not a pull request, is never read as a reviewed member', () => {
  const s = Object.assign(scene('normal'), { rest: true, issues: [2] });
  const asks = /example\/repo#50 is a merge train, but Toolkit could not tell whether it lands a RISKY pull request \(#2 could not be read as a pull request\)/;
  waits(s, asks, 'GraphQL says not found');
  s.github = 403;
  waits(s, asks, 'GraphQL refused');
  // Closed meanwhile, a real pull request is in no open list and its review still counts.
  Object.assign(s, { issues: [], open: [{ number: 1, headRefOid: s.heads[1] }, { number: 50, headRefOid: s.head }] });
  lands(s, 'a closed member');
});

test('hand-merged work that reviews cover, and a pull request\'s own RISKY work, still land with no card', () => {
  const s = scene('normal');
  const { f } = s;
  lands(at(s, merge(f, commit(f, 'main', { 'e.txt': 'tidy\n' }), s.heads[1]), [1, 2]), 'a reviewed NORMAL pull request merged in');
  // Its own commits and its merge's edits are what its own review covers.
  lands(at(s, merge(f, commit(f, 'main', { 'setup-own.cjs': 'own\n' }), s.heads[1], { 'setup-own.cjs': 'own, joined\n' }), [1, 2]), 'its own RISKY files');
});

// PR 2168 G2 L2, as PR 1518 landed. Red before: "git could not read its commits here (diff-tree)".
test('a member with two merge bases has its own change read from both', () => {
  const s = scene('normal');
  const { f } = s;
  const crossed = (mine, files = {}) => {
    // The default branch and the member each merged the other's first commit.
    const left = commit(f, 'main', { 'setup-main.cjs': 'on main\n', 'both.txt': 'left\n' });
    const right = commit(f, 'main', { 'member.txt': 'early\n' });
    const main = commit(f, merge(f, left, right), { 'main.txt': 'later\n' });
    const member = commit(f, merge(f, right, left, files), mine);
    assert.equal(f.git('merge-base', '--all', main, member).split('\n').length, 2);
    f.git('update-ref', 'refs/remotes/origin/main', main);
    Object.assign(s, { main, body: s.written.replaceAll(s.heads[2], member), comments: { 2: [s.verdict(2, 'NORMAL', member)] },
      open: [{ number: 1, headRefOid: s.heads[1] }, { number: 2, headRefOid: member }],
      head: merge(f, merge(f, main, s.heads[1], {}, `Merge train: board #1 at ${s.heads[1].slice(0, 12)}`), member, {}, `Merge train: board #2 at ${member.slice(0, 12)}`) });
  };
  try {
    crossed({ 'c.txt': 'change 2\n' });
    lands(s, 'the default branch\'s RISKY file is not the member\'s change');
    crossed({ 'setup-mine.cjs': 'mine\n' });
    waits(s, /lands RISKY #2,/);
    // What it changed inside its own merge counts too.
    crossed({ 'c.txt': 'change 2\n' }, { 'setup-main.cjs': 'undone\n' });
    waits(s, /lands RISKY #2,/);
  } finally { f.git('update-ref', 'refs/remotes/origin/main', 'main'); }
});
