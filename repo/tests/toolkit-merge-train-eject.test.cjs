'use strict';

// Merge-train eject: taking a boarded member off a pushed train with recorded reverts.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { spawnSync } = require('node:child_process');
const train = require('../scripts/toolkit-merge-train.cjs');
const { fixture, built, MEMBER_BODY } = require('./support/merge-train-fixture.cjs');
const checkFacts = require('./support/check-facts.cjs');

test('eject takes a boarded member off a bumped train with reverts on top, re-bumps without it and verifies', t => {
  const f = fixture(t);
  const one = f.branch('pr-1', { 'b.txt': 'b\n' });
  const two = f.branch('pr-2', { 'c.txt': 'c\n' });
  const three = f.branch('pr-3', { 'd.txt': 'd\n' });
  const { result, out } = built(f, [f.member(1, one), f.member(2, two, { bump: 'minor' }), f.member(3, three)]);
  assert.equal(f.git('show', `${result.head}:VERSION`), '1.1.0');
  const cli = f.cli('eject', '--manifest', out, '--branch', 'toolkit-train/one', '--pr', '2', '--reason', 'failed its review after boarding', '--main', 'main');
  assert.equal(cli.status, 0, cli.stdout + cli.stderr);
  const ejected = JSON.parse(cli.stdout);
  assert.deepEqual(ejected.members, [1, 3]);
  assert.equal(ejected.reverts.length, 2, 'the old bump, then the boarding merge');
  assert.equal(ejected.reverts[0].of, result.bump);
  assert.ok(ejected.bump, 'a fresh bump for the members left');
  assert.match(ejected.rejoin, new RegExp(`git revert --no-edit ${ejected.reverts[1].commit}`));
  assert.deepEqual(ejected.next, [`push toolkit-train/one (no force), run verify and wait for CI; #2 stays open and must move off ${two.slice(0, 12)} or close before the train lands`], 'a list, as every other command gives it');
  assert.ok(spawnSync('git', ['merge-base', '--is-ancestor', result.head, ejected.head], { cwd: f.repo }).status === 0, 'the old train head stays in history: no rewrite');
  assert.equal(f.git('rev-parse', 'toolkit-train/one'), ejected.head, 'the same branch moves forward');
  assert.equal(f.git('show', `${ejected.head}:VERSION`), '1.0.1', 'bumped at the level of the members left');
  assert.equal(spawnSync('git', ['cat-file', '-e', `${ejected.head}:c.txt`], { cwd: f.repo }).status !== 0, true, 'the ejected change is gone');
  assert.equal(f.git('show', `${ejected.head}:d.txt`), 'd');
  assert.equal(f.git('status', '--porcelain'), '');
  assert.equal(f.git('rev-parse', '--abbrev-ref', 'HEAD'), 'main', 'the caller\'s checkout stays on its own branch');
  const record = JSON.parse(fs.readFileSync(out, 'utf8'));
  assert.deepEqual(record.members.map(member => member.pr), [1, 3]);
  assert.deepEqual(record.ejected, [{ pr: 2, head: two, bump: 'minor', reason: 'failed its review after boarding', merge: f.git('rev-parse', `${result.head}~2`), reverts: ejected.reverts }]);
  const verified = train.run(['verify', '--manifest', out, '--head', 'toolkit-train/one', '--main', 'main'], f.repo, f.opts);
  assert.equal(verified.ok, true, verified.problems.join('\n'));
  assert.match(train.body(train.checkManifest(record)), /^Ejected: #2 at `[0-9a-f]{12}` \(failed its review after boarding\); its boarding is reverted by `[0-9a-f]{12}`, so it does not land with this train\.$/m);

  const again = train.run(['eject', '--manifest', out, '--branch', 'toolkit-train/one', '--pr', '3', '--reason', 'second thoughts', '--main', 'main'], f.repo, f.opts);
  assert.equal(again.ok, true, JSON.stringify(again));
  assert.equal(again.reverts[0].of, ejected.bump, 'a second eject replaces the re-bump');
  const twice = train.run(['verify', '--manifest', out, '--head', 'toolkit-train/one', '--main', 'main'], f.repo, f.opts);
  assert.equal(twice.ok, true, twice.problems.join('\n'));
  assert.throws(() => train.run(['eject', '--manifest', out, '--branch', 'toolkit-train/one', '--pr', '1', '--reason', 'last', '--main', 'main'], f.repo, f.opts), /last member: close the train pull request instead/);
});

// G2 Low: eject and catchup needed a clean checkout of the train, so run from the primary checkout they
// left it on the train branch (the build case of 27 November). Now, like build and join, they work in a
// temporary worktree of their own on --branch and leave the caller's checkout as it is.
test('eject and catchup work on --branch in a worktree of their own and leave the caller\'s checkout as it is', t => {
  const f = fixture(t);
  const one = f.branch('pr-1', { 'b.txt': 'b\n' });
  const two = f.branch('pr-2', { 'c.txt': 'c\n' });
  const three = f.branch('pr-3', { 'd.txt': 'd\n' });
  const first = built(f, [f.member(1, one)]);
  const out = path.join(f.root, 'stacked.json');
  const stacked = train.run(['build', '--manifest', f.manifestFile({ members: [f.member(2, two), f.member(3, three)] }, 'stacked-in.json'), '--branch', 'toolkit-train/two', '--main', 'main', '--onto', first.result.head, '--live', first.open, '--out', out], f.repo, f.opts);
  assert.equal(stacked.ok, true, JSON.stringify(stacked));
  f.git('switch', '--quiet', '-c', 'my-work', f.main);
  f.write('notes.txt', 'unsaved\n');
  const ejected = train.run(['eject', '--manifest', out, '--branch', 'toolkit-train/two', '--pr', '3', '--reason', 'failed review', '--main', first.result.head], f.repo, f.opts);
  assert.equal(ejected.ok, true, JSON.stringify(ejected));
  assert.equal(f.git('rev-parse', 'toolkit-train/two'), ejected.head, 'the train branch moved forward');
  // The landing merges (train one holds main, so the merge's tree is train one's), and main moves on
  // without this checkout leaving its branch; catchup then brings main into the stacked train from here.
  f.git('branch', '--force', 'main', f.git('commit-tree', `${first.result.head}^{tree}`, '-p', 'main', '-p', first.result.head, '-m', 'Merge train one'));
  const caught = train.run(['catchup', '--manifest', out, '--branch', 'toolkit-train/two', '--main', 'main'], f.repo, f.opts);
  assert.equal(caught.ok, true, JSON.stringify(caught));
  assert.equal(f.git('rev-parse', 'toolkit-train/two'), caught.head, 'the train branch moved forward');
  assert.equal(f.git('rev-parse', '--abbrev-ref', 'HEAD'), 'my-work', 'the caller\'s checkout stays on its branch');
  assert.equal(f.git('status', '--porcelain'), '?? notes.txt', 'its files stay as they were');
  assert.equal(f.git('worktree', 'list', '--porcelain').split('\n\n').filter(Boolean).length, 1, 'no worktree is left behind');
  // A branch checked out anywhere is refused before anything moves, and --branch is required.
  f.git('switch', '--quiet', 'toolkit-train/two');
  assert.throws(() => train.run(['eject', '--manifest', out, '--branch', 'toolkit-train/two', '--pr', '2', '--reason', 'x', '--main', 'main'], f.repo, f.opts), /toolkit-train\/two is checked out in .*; switch that checkout to another branch first \(eject works in a temporary worktree of its own\)/);
  assert.throws(() => train.run(['catchup', '--manifest', out, '--main', 'main'], f.repo, f.opts), /--branch is required: the train branch catchup works on/);
});

test('verify accepts only the recorded reverts, each identical to Git\'s own revert', t => {
  const f = fixture(t);
  const one = f.branch('pr-1', { 'b.txt': 'b\n' });
  const two = f.branch('pr-2', { 'c.txt': 'c\n' });
  const { out } = built(f, [f.member(1, one), f.member(2, two)]);
  const before = JSON.parse(fs.readFileSync(out, 'utf8'));
  const result = train.run(['eject', '--manifest', out, '--branch', 'toolkit-train/one', '--pr', '2', '--reason', 'failed review', '--main', 'main'], f.repo, f.opts);
  assert.equal(result.ok, true, JSON.stringify(result));
  const record = JSON.parse(fs.readFileSync(out, 'utf8'));
  const check = (value, head = 'toolkit-train/one') => {
    const file = path.join(f.root, 'check.json');
    fs.writeFileSync(file, JSON.stringify(value));
    return train.run(['verify', '--manifest', file, '--head', head, '--main', 'main'], f.repo, f.opts);
  };
  let refused = check(before);
  assert.ok(refused.problems.some(problem => /a commit of its own inside the train/.test(problem)), 'an unrecorded revert is refused: ' + refused.problems.join('\n'));

  const unrecorded = structuredClone(record);
  unrecorded.ejected[0].reverts = unrecorded.ejected[0].reverts.filter(revert => revert.of === record.ejected[0].merge);
  refused = check(unrecorded);
  assert.ok(refused.problems.some(problem => /a commit of its own inside the train/.test(problem)), refused.problems.join('\n'));

  const boardRevert = record.ejected[0].reverts.find(revert => revert.of === record.ejected[0].merge).commit;
  f.git('switch', '--quiet', '-C', 'edited-revert', `${boardRevert}~1`);
  f.git('revert', '--no-commit', '-m', '1', record.ejected[0].merge);
  f.write('sneak.txt', 'smuggled inside a revert\n');
  f.git('add', '--all');
  f.git('commit', '--quiet', '-m', 'edited revert');
  const edited = structuredClone(record);
  edited.ejected[0].reverts = [{ commit: f.git('rev-parse', 'HEAD'), of: record.ejected[0].merge }];
  refused = check(edited, 'edited-revert');
  assert.ok(refused.problems.some(problem => /differs from Git's own revert/.test(problem)), refused.problems.join('\n'));

  const missing = structuredClone(record);
  missing.ejected[0].reverts.push({ commit: 'e'.repeat(40), of: 'f'.repeat(40) });
  refused = check(missing);
  assert.ok(refused.problems.some(problem => /recorded revert eeeeeeeeeeee is not on the train/.test(problem)), refused.problems.join('\n'));

  assert.throws(() => train.checkManifest({ ...record, members: [...record.members, f.member(2, 'a'.repeat(40))] }), /rejoins only a later train/);
  assert.throws(() => train.checkManifest({ ...record, ejected: [{ ...record.ejected[0], reverts: record.ejected[0].reverts.filter(revert => revert.of !== record.ejected[0].merge) }] }), /no recorded revert undoes its boarding merge/);
});

test('eject refuses a member a later member builds on and leaves the train as it was', t => {
  const f = fixture(t);
  const one = f.branch('pr-1', { 'b.txt': 'b from 1\n' });
  f.git('switch', '--quiet', '-c', 'pr-2', one);
  f.write('b.txt', 'b from 1, changed by 2\n');
  f.git('add', '--all');
  f.git('commit', '--quiet', '-m', 'work on pr-2');
  const two = f.git('rev-parse', 'HEAD');
  f.git('switch', '--quiet', 'main');
  const { result, out } = built(f, [f.member(1, one), f.member(2, two)]);
  const before = fs.readFileSync(out, 'utf8');
  const refused = train.run(['eject', '--manifest', out, '--branch', 'toolkit-train/one', '--pr', '1', '--reason', 'failed review', '--main', 'main'], f.repo, f.opts);
  assert.equal(refused.ok, false);
  assert.match(refused.problems[0], /^#2 is built on #1: a later member builds on it, so eject that member first$/);
  assert.equal(f.git('rev-parse', 'toolkit-train/one'), result.head, 'the train branch did not move');
  assert.equal(f.git('status', '--porcelain'), '');
  assert.equal(fs.readFileSync(out, 'utf8'), before, 'the manifest is unchanged');
});

test('a stacked train ejects with one revert, and land waits until the ejected pull request moves on', t => {
  const f = fixture(t);
  const one = f.branch('pr-1', { 'b.txt': 'b\n' });
  const two = f.branch('pr-2', { 'c.txt': 'c\n' });
  const three = f.branch('pr-3', { 'd.txt': 'd\n' });
  const first = built(f, [f.member(1, one)]);
  const out = path.join(f.root, 'stacked.json');
  const stacked = train.run(['build', '--manifest', f.manifestFile({ members: [f.member(2, two), f.member(3, three)] }, 'stacked-in.json'), '--branch', 'toolkit-train/two', '--main', 'main', '--onto', first.result.head, '--live', first.open, '--out', out], f.repo, f.opts);
  const result = train.run(['eject', '--manifest', out, '--branch', 'toolkit-train/two', '--pr', '3', '--reason', 'failed review', '--main', first.result.head], f.repo, f.opts);
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.equal(result.reverts.length, 1, 'no bump to replace on a stacked train');
  assert.equal(result.bump, null);
  assert.ok(stacked.head);

  const solo = built(f, [f.member(1, one), f.member(2, two)]);
  const ejected = train.run(['eject', '--manifest', solo.out, '--branch', 'toolkit-train/one', '--pr', '2', '--reason', 'failed review', '--main', 'main'], f.repo, f.opts);
  const live = path.join(f.root, 'live.json');
  const facts = { default_branch: 'main', ...checkFacts.live(ejected.head, checkFacts.GREEN), 60: { state: 'OPEN', base: 'main', head: ejected.head, body: MEMBER_BODY }, 1: { state: 'OPEN', head: one, body: MEMBER_BODY }, 2: { state: 'OPEN', head: two, body: MEMBER_BODY } };
  fs.writeFileSync(live, JSON.stringify(facts));
  const waiting = train.run(['land', '--manifest', solo.out, '--pr', '60', '--head', ejected.head, '--main', 'main', '--live', live], f.repo, f.opts);
  assert.equal(waiting.ok, false);
  assert.ok(waiting.problems.some(problem => /ejected #2 is still open at .* GitHub would mark it merged/.test(problem)), waiting.problems.join('\n'));
  fs.writeFileSync(live, JSON.stringify({ ...facts, 2: { state: 'OPEN', head: 'f'.repeat(40), body: MEMBER_BODY } }));
  const ready = train.run(['land', '--manifest', solo.out, '--pr', '60', '--head', ejected.head, '--main', 'main', '--live', live], f.repo, f.opts);
  assert.equal(ready.ok, true, ready.problems.join('\n'));
  fs.writeFileSync(live, JSON.stringify({ ...facts, 2: { state: 'CLOSED', head: two, body: MEMBER_BODY } }));
  assert.equal(train.run(['land', '--manifest', solo.out, '--pr', '60', '--head', ejected.head, '--main', 'main', '--live', live], f.repo, f.opts).ok, true);

  // Once the running train lands, the stacked train catches up even though its head is an eject revert.
  f.git('switch', '--quiet', 'main');
  f.git('merge', '--quiet', '--no-ff', '--no-edit', first.result.head);
  const caught = train.run(['catchup', '--manifest', out, '--branch', 'toolkit-train/two', '--main', 'main'], f.repo, f.opts);
  assert.equal(caught.ok, true, JSON.stringify(caught));
  assert.ok(caught.bump, 'the bump comes after the catch-up merge');
  assert.equal(JSON.parse(fs.readFileSync(out, 'utf8')).stacked, undefined, 'catchup drops the stacked mark');
  const checked = train.run(['verify', '--manifest', out, '--head', 'toolkit-train/two', '--main', 'main'], f.repo, f.opts);
  assert.equal(checked.ok, true, checked.problems.join('\n'));
  assert.equal(f.git('show', `${caught.head}:c.txt`), 'c');
  assert.equal(spawnSync('git', ['cat-file', '-e', `${caught.head}:d.txt`], { cwd: f.repo }).status !== 0, true, 'the ejected member stays out');
});

test('eject refuses a member that a later member is built on even when they touch different files, and verify refuses such a train', t => {
  const f = fixture(t);
  const one = f.branch('pr-1', { 'b.txt': 'b from 1\n' });
  f.git('switch', '--quiet', '-c', 'pr-2', one);
  f.write('c.txt', 'c from 2, built on 1\n');
  f.git('add', '--all');
  f.git('commit', '--quiet', '-m', 'work on pr-2');
  const two = f.git('rev-parse', 'HEAD');
  f.git('switch', '--quiet', 'main');
  const three = f.branch('pr-3', { 'd.txt': 'd\n' });
  const { result, out } = built(f, [f.member(1, one), f.member(2, two), f.member(3, three)]);
  const refused = train.run(['eject', '--manifest', out, '--branch', 'toolkit-train/one', '--pr', '1', '--reason', 'failed review', '--main', 'main'], f.repo, f.opts);
  assert.equal(refused.ok, false);
  assert.match(refused.problems[0], /^#2 is built on #1: a later member builds on it, so eject that member first$/);
  assert.equal(f.git('rev-parse', 'toolkit-train/one'), result.head, 'the train branch did not move');

  // A train put together by hand with #1 reverted under #2 does not verify.
  f.git('switch', '--quiet', '-C', 'by-hand', 'main');
  f.git('merge', '--quiet', '--no-ff', '--no-edit', one);
  const board = f.git('rev-parse', 'HEAD');
  f.git('merge', '--quiet', '--no-ff', '--no-edit', two);
  f.git('revert', '--no-edit', '-m', '1', board);
  const manifest = f.manifestFile({ bump_command: 'none', members: [f.member(2, two, { bump: 'none' })], ejected: [{ pr: 1, head: one, bump: 'patch', reason: 'by hand', merge: board, reverts: [{ commit: f.git('rev-parse', 'HEAD'), of: board }] }] }, 'by-hand.json');
  const checked = train.run(['verify', '--manifest', manifest, '--head', 'by-hand', '--main', 'main'], f.repo, f.opts);
  assert.ok(checked.problems.some(problem => /#2 is built on ejected #1: it cannot land without the change it was reviewed on/.test(problem)), checked.problems.join('\n'));
});

// eject returned its next step as a string and the printer maps a list, so run without --json it moved
// the branch and then crashed ("result.next.map is not a function", exit 2) before printing what is owed.
// Red on main (1eb40a2).
test('eject run without --json prints its result and next step, and exits 0', t => {
  const f = fixture(t);
  const one = f.branch('pr-1', { 'b.txt': 'b\n' });
  const two = f.branch('pr-2', { 'c.txt': 'c\n' });
  const { out } = built(f, [f.member(1, one), f.member(2, two)]);
  const script = path.join(__dirname, '..', 'scripts', 'toolkit-merge-train.cjs');
  const run = spawnSync(process.execPath, [script, 'eject', '--manifest', out, '--branch', 'toolkit-train/one', '--pr', '2', '--reason', 'failed its review after boarding', '--main', 'main'],
    { cwd: f.repo, encoding: 'utf8', env: { ...process.env, HOME: path.join(f.root, 'home'), USERPROFILE: path.join(f.root, 'home') } });
  assert.equal(run.stderr, '');
  assert.equal(run.status, 0, run.stdout);
  const lines = run.stdout.trimEnd().split('\n');
  assert.equal(lines[0], 'OK');
  const record = JSON.parse(fs.readFileSync(out, 'utf8')).ejected[0];
  const boardRevert = record.reverts.find(revert => revert.of === record.merge).commit;
  assert.ok(lines.includes(`rejoin: after this train lands, on #2's branch: merge main, then git revert --no-edit ${boardRevert}, fix it and pass a fresh review; it boards a later train`), run.stdout);
  assert.deepEqual(lines.slice(-2), ['Next:', `- push toolkit-train/one (no force), run verify and wait for CI; #2 stays open and must move off ${two.slice(0, 12)} or close before the train lands`]);
});
