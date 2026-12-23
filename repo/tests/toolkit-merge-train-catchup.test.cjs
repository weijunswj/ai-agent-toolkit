'use strict';

// #1030 row 152: a train with its version bump on could not take a newer main (train PR 2290 on 22 Dec 2026:
// PR 2289 landed first, and catchup refused "only a stacked train catches up; rebuild this one on main"), so
// every landing beside it cost a rebuild, a new pull request and the old one's close. catchup now brings such a
// train up to date on its own branch: the bump is reverted, main merged and one bump made on top, with every
// member at its reviewed head. A conflict with main is refused, never resolved.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const train = require('../scripts/toolkit-merge-train.cjs');
const { ADDED, fixture, built, MEMBER_BODY, routeFacts } = require('./support/merge-train-fixture.cjs');
const checkFacts = require('./support/check-facts.cjs');

const TRAIN = 'toolkit-train/one';
const read = file => JSON.parse(fs.readFileSync(file, 'utf8'));
const run = (f, command, ...args) => train.run([command, ...args], f.repo, f.opts);
const catchup = (f, manifest) => run(f, 'catchup', '--manifest', manifest, '--branch', TRAIN, '--main', 'main');
const verify = (f, manifest, head = TRAIN) => run(f, 'verify', '--manifest', manifest, '--head', head, '--main', 'main');

// Lands `files` on main the way a pull request with its own bump does: a merge commit whose tree holds a new version.
function landBeside(f, files, version) {
  const name = `beside-${version}`;
  f.git('switch', '--quiet', '-c', name, 'main');
  for (const [rel, text] of Object.entries({ ...files, VERSION: `${version}\n` })) f.write(rel, text);
  f.git('add', '--all');
  f.git('commit', '--quiet', '-m', `work on ${name}`);
  f.git('switch', '--quiet', 'main');
  f.git('merge', '--quiet', '--no-ff', '--no-edit', name);
  return f.git('rev-parse', 'HEAD');
}

test('row 152: catchup brings a train with its bump up to date: same members, one bump on the new main, verify and land accept it', t => {
  const f = fixture(t);
  const one = f.branch('pr-1', { 'b.txt': 'b\n' });
  const two = f.branch('pr-2', { 'c.txt': 'c\n' }, ADDED);
  const first = built(f, [f.member(1, one), f.member(2, two)]);
  assert.equal(f.git('show', `${first.result.head}:VERSION`), '1.1.0');
  const main = landBeside(f, { 'd.txt': 'd\n' }, '1.0.1');
  const before = read(first.out);
  const caught = catchup(f, first.out);
  assert.equal(caught.ok, true, JSON.stringify(caught));
  assert.equal(f.git('rev-parse', TRAIN), caught.head);
  assert.equal(f.git('merge-base', '--is-ancestor', first.result.head, caught.head), '', 'forward only, so it needs no force');
  assert.equal(f.git('merge-base', '--is-ancestor', main, caught.head), '', 'the new main is in');
  // On top of the old head: the bump's revert, main as one merge, one new bump.
  assert.deepEqual(f.git('log', '--first-parent', '--format=%s', `${first.result.head}..${caught.head}`).split('\n'), [
    'Merge train: bump minor for #1, #2', `Merge train: catch up with main at ${main.slice(0, 12)}`, `Merge train: revert the bump to catch up with main at ${main.slice(0, 12)}`]);
  assert.equal(f.git('show', `${caught.head}:VERSION`), '1.1.0', 'one bump at the notes\' level, against the new main');
  assert.equal(f.git('show', `${caught.head}:d.txt`), 'd');
  const after = read(first.out);
  assert.deepEqual(after.members, before.members, 'every member keeps its reviewed head');
  assert.deepEqual(after.rebumps, [{ commit: f.git('rev-parse', `${caught.head}~2`), of: first.result.head }]);
  assert.equal(f.git('rev-parse', '--abbrev-ref', 'HEAD'), 'main', 'the caller\'s checkout did not move');
  const checked = verify(f, first.out);
  assert.equal(checked.ok, true, checked.problems.join('\n'));
  // land names the merge at the new head.
  const live = path.join(f.root, 'live.json');
  fs.writeFileSync(live, JSON.stringify({ default_branch: 'main', ...routeFacts(caught.head, [[1, one], [2, two]]), ...checkFacts.live(caught.head, checkFacts.GREEN), 50: { state: 'OPEN', base: 'main', head: caught.head, body: MEMBER_BODY },
    1: { state: 'OPEN', head: one, body: MEMBER_BODY }, 2: { state: 'OPEN', head: two, body: MEMBER_BODY } }));
  const landing = run(f, 'land', '--manifest', first.out, '--pr', '50', '--head', caught.head, '--main', 'main', '--live', live);
  assert.equal(landing.ok, true, landing.problems.join('\n'));
  assert.equal(landing.merge.head, caught.head);
  // The record is what makes the revert allowed.
  const loose = f.manifestFile({ ...after, rebumps: undefined }, 'loose.json');
  assert.equal(verify(f, loose).ok, false);

  // Main moves again: the same step works again, each old bump judged on the main it was made for.
  landBeside(f, { 'e.txt': 'e\n' }, '1.2.0');
  const again = catchup(f, first.out);
  assert.equal(again.ok, true, JSON.stringify(again));
  assert.equal(read(first.out).rebumps.length, 2);
  assert.equal(f.git('show', `${again.head}:VERSION`), '1.3.0', 'a landing that took this version first moves the train past it');
  assert.equal(verify(f, first.out).ok, true);
  assert.throws(() => catchup(f, first.out), /main is already inside the train/);
});

test('row 152: a conflict with main refuses and leaves the branch and the manifest as they were', t => {
  const f = fixture(t);
  const one = f.branch('pr-1', { 'a.txt': 'one\nTWO from 1\nthree\n' });
  const first = built(f, [f.member(1, one)]);
  const manifest = fs.readFileSync(first.out, 'utf8');
  landBeside(f, { 'a.txt': 'one\nTWO on main\nthree\n' }, '1.0.1');
  const refused = catchup(f, first.out);
  assert.equal(refused.ok, false);
  assert.match(refused.problems.join('\n'), /main conflicts with the train, and catchup never resolves a conflict: rebuild the train on main on a new branch \(build with --replaces/);
  assert.equal(f.git('rev-parse', TRAIN), first.result.head);
  assert.equal(fs.readFileSync(first.out, 'utf8'), manifest);
  assert.equal(f.git('worktree', 'list', '--porcelain').split('\n\n').filter(Boolean).length, 1, 'no worktree is left behind');
});

test('row 152: a train that does not verify, or whose member reached main by itself, is not caught up', t => {
  const f = fixture(t);
  const one = f.branch('pr-1', { 'b.txt': 'b\n' });
  const two = f.branch('pr-2', { 'c.txt': 'c\n' });
  const first = built(f, [f.member(1, one), f.member(2, two)]);
  // A commit of its own on top of the bump: the train is refused as it stands.
  f.git('switch', '--quiet', TRAIN);
  f.write('extra.txt', 'extra\n');
  f.git('add', 'extra.txt');
  f.git('commit', '--quiet', '-m', 'by hand');
  const edited = f.git('rev-parse', 'HEAD');
  f.git('switch', '--quiet', 'main');
  landBeside(f, { 'd.txt': 'd\n' }, '1.0.1');
  const unverified = catchup(f, first.out);
  assert.equal(unverified.ok, false);
  assert.match(unverified.problems[1], /does not verify as this train on the main it holds/);
  assert.equal(f.git('rev-parse', TRAIN), edited);
  // The train as built, but member #2 lands alone first: the result would carry a member main holds.
  f.git('branch', '--force', TRAIN, first.result.head);
  f.git('merge', '--quiet', '--no-ff', '--no-edit', two);
  const carried = catchup(f, first.out);
  assert.equal(carried.ok, false);
  assert.match(carried.problems.join('\n'), /#2 is already on main: drop it from this train and rebuild it/);
  assert.equal(f.git('rev-parse', TRAIN), first.result.head);
});

test('row 152: a caught-up train still takes a joiner and still ejects a member', t => {
  const f = fixture(t);
  const one = f.branch('pr-1', { 'b.txt': 'b\n' });
  const two = f.branch('pr-2', { 'c.txt': 'c\n' });
  const three = f.branch('pr-3', { 'g.txt': 'g\n' }, ADDED);
  const first = built(f, [f.member(1, one), f.member(2, two)]);
  landBeside(f, { 'd.txt': 'd\n' }, '1.0.1');
  const add = head => f.manifestFile({ join: { pr: 50, branch: TRAIN, head }, members: [f.member(3, three)] }, 'add.json');
  // Before it caught up, join says so rather than naming a bump that does not reproduce.
  const early = run(f, 'join', '--manifest', first.out, '--add', add(first.result.head), '--main', 'main', '--live', f.noTrains);
  assert.equal(early.ok, false);
  assert.match(early.problems[0], /^nothing joined: main moved past this train, so it catches up first: run catchup on its branch \(node ".*toolkit-merge-train\.cjs" catchup --manifest .* --branch toolkit-train\/one\)/);
  const caught = catchup(f, first.out);
  assert.equal(caught.ok, true, JSON.stringify(caught));
  const joined = run(f, 'join', '--manifest', first.out, '--add', add(caught.head), '--main', 'main', '--live', f.noTrains);
  assert.equal(joined.ok, true, JSON.stringify(joined));
  assert.equal(verify(f, first.out).ok, true);
  const ejected = run(f, 'eject', '--manifest', first.out, '--branch', TRAIN, '--pr', '2', '--reason', 'red CI', '--main', 'main');
  assert.equal(ejected.ok, true, JSON.stringify(ejected));
  const checked = verify(f, first.out);
  assert.equal(checked.ok, true, checked.problems.join('\n'));
  assert.equal(f.git('show', `${TRAIN}:VERSION`), '1.1.0');
});
