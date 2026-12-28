'use strict';

// Merge train carried members and stowaways, the edge shapes: an unlisted pull request inside a member
// ejected after boarding (land), a joiner inside a member that boarded before the join, a rebuild from
// a manifest whose ejected rows a candidate holds, a member holding a listed pull request that cannot
// board, a stacked build listing a member of the train below, and a pull request built on an ejected
// head once that change is restored on main. The closure-matrix rows are in
// toolkit-merge-train-carried.test.cjs and toolkit-merge-train-carried-land.test.cjs.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const checkFacts = require('./support/check-facts.cjs');
const { fixture, built, MEMBER_BODY } = require('./support/merge-train-fixture.cjs');
const { buildTrain, commitOn, mergedOn, openPulls, read, run } = require('./support/merge-train-carried.cjs');
const TRAIN = new (require('../scripts/toolkit-landing-commands.cjs').LandingCommands)().script('toolkit-merge-train.cjs');
const { quotedWord } = require('../scripts/toolkit-printed-path.cjs');

const ejectFrom = (f, out, branch, pr) => run(f, 'eject', '--manifest', out, '--branch', branch, '--pr', String(pr), '--reason', 'failed review', '--main', 'main');

test('land refuses an open pull request inside a member ejected after boarding', t => {
  const f = fixture(t);
  const x1 = commitOn(f, 'pr-1', f.main, { 'x1.txt': 'x1\n' });
  const x2 = commitOn(f, 'pr-1', x1, { 'x2.txt': 'x2\n' });
  const y = f.branch('pr-2', { 'y.txt': 'y\n' });
  const { result, out } = buildTrain(f, [f.member(1, x2), f.member(2, y)]);
  assert.deepEqual(result.boarded, [1, 2]);
  assert.equal(ejectFrom(f, out, 'toolkit-train/one', 1).ok, true);
  const head = f.git('rev-parse', 'toolkit-train/one');
  // #9 is opened at x1 (a split of #1) after the eject; #1 itself is closed, so the ejected-open check passes.
  const live = path.join(f.root, 'live.json');
  const pulls = JSON.parse(fs.readFileSync(openPulls(f, 'open', [[9, x1], [2, y], [70, head]]), 'utf8')).pulls;
  fs.writeFileSync(live, JSON.stringify({ default_branch: 'main', ...checkFacts.live(head, checkFacts.GREEN), merge_states: { 70: 'clean' }, 70: { state: 'OPEN', base: 'main', head },
    1: { state: 'CLOSED', head: x2, body: MEMBER_BODY }, 2: { state: 'OPEN', head: y, body: MEMBER_BODY }, pulls }));
  const landed = run(f, 'land', '--manifest', out, '--pr', '70', '--head', head, '--main', 'main', '--live', live);
  assert.equal(landed.ok, false, 'main landed the train and GitHub marked #9 merged with its change reverted');
  assert.deepEqual(landed.problems, [`#9 is open and not on this train's manifest, but its head ${x1.slice(0, 12)} is inside the train (ejected #1's commits stay in it under the eject revert and hold it): GitHub would mark it merged when the train lands though its change is reverted. Close #9 or push its next commit first, or rebuild the train without #1`]);
  assert.equal(landed.merge, null);
});

test('join refuses a joiner inside a member that boarded before the join, and leaves the train as it was', t => {
  const f = fixture(t);
  const j = commitOn(f, 'pr-7', f.main, { 'j.txt': 'j\n' });
  const m = commitOn(f, 'pr-2', j, { 'm.txt': 'm\n' });
  const first = buildTrain(f, [f.member(2, m)]);
  assert.equal(first.result.ok, true, JSON.stringify(first.result));
  const before = fs.readFileSync(first.out, 'utf8');
  const add = f.manifestFile({ join: { pr: 50, branch: 'toolkit-train/one', head: first.result.head }, members: [f.member(7, j)] }, 'add-inside.json');
  const joined = run(f, 'join', '--manifest', first.out, '--add', add, '--main', 'main', '--live', openPulls(f, 'open-inside', [[7, j], [2, m]]));
  assert.equal(joined.ok, false, 'main carried #7 and the joined train no longer verified');
  assert.deepEqual(joined.problems, ['nothing joined', `#7 is inside #2, which boarded before this join, so it cannot join this train. To board it, run find for it alone (node "${TRAIN}" find --pr 7 --out <file>), add the member entry it writes for #7 to the members in ${first.out}, then rebuild the train with it on a new branch (node "${TRAIN}" build --manifest ${quotedWord(first.out)} --branch toolkit-train/one-r2 --replaces 50 --out ${quotedWord(first.out)}), where it boards as carried, and follow build's steps to open that train's pull request and close #50`]);
  assert.equal(f.git('rev-parse', 'toolkit-train/one'), first.result.head);
  assert.equal(fs.readFileSync(first.out, 'utf8'), before);
  // Rebuilt with it listed, it boards as carried and the train verifies.
  const rebuilt = buildTrain(f, [f.member(2, m), f.member(7, j)], { name: 'rebuilt', live: openPulls(f, 'rebuilt', [[7, j], [2, m]]) });
  assert.deepEqual(rebuilt.result.carried, [7]);
  assert.equal(run(f, 'verify', '--manifest', rebuilt.out, '--head', rebuilt.result.head, '--main', 'main').ok, true);
});

test('build counts a row the input lists as ejected as unlisted, so a rebuild never leaves it uncounted inside a candidate', t => {
  const f = fixture(t);
  const a = commitOn(f, 'pr-1', f.main, { 'a1.txt': 'a\n' });
  const b = commitOn(f, 'pr-2', a, { 'b.txt': 'b\n' });
  const { result, manifest } = buildTrain(f, [f.member(2, b)], { live: openPulls(f, 'open', [[1, a], [2, b]]),
    extra: { ejected: [{ pr: 1, head: a, reason: 'conflicts with the train; land it on its own, or rejoin once find --pr says its resolution carries or is reviewed' }] } });
  assert.equal(result.ok, false, 'main built and verified a train that GitHub would mark #1 merged with, uncounted');
  assert.deepEqual(result.problems, [`#1 is open and not on this train's manifest, but its head ${a.slice(0, 12)} is inside the train (#2's head holds it): GitHub would mark it merged when the train lands without the train counting it. Run find with it added (node "${TRAIN}" find --pr 1,2 --out <file>), then build again; or move #2 off it`]);
  assert.equal(manifest, null);
});

test('build ejects a member that holds a listed pull request which cannot board', t => {
  const f = fixture(t);
  const one = f.branch('pr-1', { 'b.txt': 'b\n' });
  const two = f.branch('pr-2', { 'c.txt': 'c\n' });
  const first = built(f, [f.member(1, one), f.member(2, two)]);
  assert.equal(ejectFrom(f, first.out, 'toolkit-train/one', 2).ok, true);
  f.git('merge', '--quiet', '--no-ff', '--no-edit', 'toolkit-train/one');
  // #2 adds a commit without restoring its ejected change; #7 is built on it and merges main, so it
  // holds the eject revert (and passes the rule on its own) but holds #2's refused head.
  const r = commitOn(f, 'pr-2', two, { 'r.txt': 'r\n' });
  const h = mergedOn(f, 'pr-7', r, 'main', {});
  const { result } = buildTrain(f, [f.member(2, r), f.member(7, h)], { name: 'later' });
  assert.deepEqual(result.boarded, []);
  assert.deepEqual(result.ejected.map(row => row.pr), [2, 7]);
  assert.match(result.ejected[0].reason, /^it holds [0-9a-f]{12}, ejected from an earlier train by [0-9a-f]{12}, without restoring it/);
  assert.match(result.ejected[1].reason, /^it holds #2, which cannot board \(it holds [0-9a-f]{12}, ejected from an earlier train/);
});

test('a stacked build names a member already on the train below as landing with that train', t => {
  const f = fixture(t);
  const one = f.branch('pr-1', { 'b.txt': 'b\n' });
  const three = f.branch('pr-3', { 'd.txt': 'd\n' });
  const front = built(f, [f.member(1, one)]);
  const { result } = buildTrain(f, [f.member(1, one), f.member(3, three)], { name: 'two', onto: front.result.head, live: front.open });
  assert.deepEqual(result.boarded, [3]);
  assert.deepEqual(result.ejected.map(row => [row.pr, row.reason]), [[1, 'already on the train this one stacks on']]);
  assert.deepEqual(result.next, ['#1: it lands with that train; drop it from this one (already on the train this one stacks on)']);
  // build prints them under "Ejected, still owed:" (G2 on PR 1814, L7).
  assert.match(require('../scripts/toolkit-merge-train.cjs').render(result), /^Ejected, still owed:\n- #1: it lands with that train; drop it from this one/m);
});

// G2 on PR 1821 (L2): an open pull request inside a candidate that build ejects for a conflict is not in the
// train, so build boards the rest. Red on 3d869fd: build refused the whole train, naming #9 inside #1.
test('build boards the rest when an unlisted pull request sits inside a candidate it ejects for a conflict', t => {
  const f = fixture(t);
  const base = commitOn(f, 'pr-9', f.main, { 'base.txt': 'base\n' });
  const one = commitOn(f, 'pr-1', base, { 'a.txt': 'one\nTWO from 1\nthree\n' });
  f.git('switch', '--quiet', 'main');
  f.write('a.txt', 'one\nTWO on main\nthree\n');
  f.git('add', '--all');
  f.git('commit', '--quiet', '-m', 'main moves on');
  const two = f.branch('pr-2', { 'c.txt': 'c\n' });
  const { result, manifest } = buildTrain(f, [f.member(1, one), f.member(2, two)], { live: openPulls(f, 'open', [[9, base], [1, one], [2, two]]) });
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.deepEqual(result.boarded, [2]);
  assert.deepEqual(result.ejected.map(row => row.pr), [1]);
  assert.match(result.ejected[0].reason, /^conflicts with the train/);
  assert.equal(f.git('rev-parse', 'toolkit-train/one'), result.head);
  assert.equal(run(f, 'verify', '--manifest', path.join(f.root, 'one.json'), '--head', result.head, '--main', 'main').ok, true);
  assert.deepEqual(manifest.members.map(member => member.pr), [2]);
  // #9 inside a member that boards still refuses, and the branch is left as it was.
  const holds = commitOn(f, 'pr-3', base, { 'd.txt': 'd\n' });
  const refused = buildTrain(f, [f.member(3, holds)], { live: openPulls(f, 'held', [[9, base], [3, holds]]) });
  assert.equal(refused.result.ok, false);
  assert.match(refused.result.problems.join('\n'), /^#9 is open and not on this train's manifest, but its head [0-9a-f]{12} is inside the train \(#3's head holds it\)/);
  assert.equal(f.git('rev-parse', 'toolkit-train/one'), result.head, 'a refused build leaves the branch where it was');
});

// G2 on PR 1821 (L4): carried pull requests count toward the cap in build and join, as find counts them in
// an open train's room. Red on 3d869fd: both took one more than the cap with a carried pull request aboard.
test('build and join count carried pull requests toward the train cap', t => {
  const f = fixture(t);
  const { MAX_MEMBERS } = require('../scripts/toolkit-merge-train.cjs');
  const member = n => f.member(n, n.toString(16).padStart(40, '0'));
  const members = Array.from({ length: MAX_MEMBERS }, (_, index) => member(index + 1));
  const carried = [{ ...member(MAX_MEMBERS + 1), by: 2 }];
  assert.throws(() => run(f, 'build', '--manifest', f.manifestFile({ members, carried }, 'full-in.json'), '--branch', 'toolkit-train/full', '--main', 'main', '--live', f.noTrains),
    new RegExp(`a train holds at most ${MAX_MEMBERS} pull requests, carried ones included; this manifest lists ${MAX_MEMBERS + 1}: board the rest on the next train$`));
  const train = f.manifestFile({ members: members.slice(1), carried }, 'train.json');
  const add = f.manifestFile({ join: { pr: 50, branch: 'toolkit-train/one', head: f.main }, members: [member(MAX_MEMBERS + 2)] }, 'add.json');
  assert.throws(() => run(f, 'join', '--manifest', train, '--add', add, '--main', 'main', '--live', f.noTrains),
    new RegExp(`a train holds at most ${MAX_MEMBERS} pull requests, carried ones included; this one has ${MAX_MEMBERS}: the rest start the next train \\(find --next-train\\)$`));
});

test('a pull request built on an ejected head boards once main restores that change', t => {
  const f = fixture(t);
  const one = f.branch('pr-1', { 'b.txt': 'b\n' });
  const two = f.branch('pr-2', { 'c.txt': 'c\n' });
  const first = built(f, [f.member(1, one), f.member(2, two)]);
  const ejected = ejectFrom(f, first.out, 'toolkit-train/one', 2);
  assert.equal(ejected.ok, true);
  const revert = ejected.reverts.find(entry => entry.of !== first.result.head).commit;
  f.git('merge', '--quiet', '--no-ff', '--no-edit', 'toolkit-train/one');
  const dependant = commitOn(f, 'pr-5', two, { 'e.txt': 'e\n' });
  assert.deepEqual(buildTrain(f, [f.member(5, dependant)], { name: 'held' }).result.boarded, [], 'held while main lacks the change');
  // #2 restores its change (merge main, revert the eject revert) and lands on its own.
  f.git('switch', '--quiet', '-C', 'pr-2', two);
  f.git('merge', '--quiet', '--no-edit', 'main');
  f.git('revert', '--no-edit', revert);
  f.git('switch', '--quiet', 'main');
  f.git('merge', '--quiet', '--no-ff', '--no-edit', 'pr-2');
  const { result, out } = buildTrain(f, [f.member(5, dependant)], { name: 'restored' });
  assert.deepEqual(result.boarded, [5], JSON.stringify(result.ejected));
  assert.equal(run(f, 'verify', '--manifest', out, '--head', result.head, '--main', 'main').ok, true);
  assert.deepEqual(read(out).members.map(entry => entry.pr), [5]);
});
