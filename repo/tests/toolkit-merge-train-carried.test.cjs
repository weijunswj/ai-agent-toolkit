'use strict';

// Merge train carried members and stowaways, the writing commands (build, join, eject, catchup): one
// row per cell of the G0 plan's closure matrix (#1030 row 5 and the #993 dependant). A listed pull
// request whose head another boarded member's head holds boards as carried by that member and counts
// in the train's bump; an open pull request the train would hold but does not list refuses. verify,
// body, land and split are in toolkit-merge-train-carried-land.test.cjs (split for CI time budgets).

const assert = require('node:assert/strict');
const test = require('node:test');
const train = require('../scripts/toolkit-merge-train.cjs');
const { fixture, built } = require('./support/merge-train-fixture.cjs');
const { buildTrain, commitOn, mergedOn, openPulls, read, run, stackedPair, stowedPair } = require('./support/merge-train-carried.cjs');
const TRAIN = new (require('../scripts/toolkit-landing-commands.cjs').LandingCommands)().script('toolkit-merge-train.cjs');

const prs = list => (list || []).map(entry => entry.pr);
const CARRIED_BY = (pr, by) => ({ pr, by });
const carriedOf = manifest => (manifest.carried || []).map(entry => CARRIED_BY(entry.pr, entry.by));
const verifies = (f, file, head) => {
  const checked = run(f, 'verify', '--manifest', file, '--head', head, '--main', 'main');
  assert.equal(checked.ok, true, checked.problems.join('\n'));
  return checked;
};

const ROWS = [
  {
    command: 'build', state: 'member', expect: 'boards; no carried list',
    run(f) {
      const one = f.branch('pr-1', { 'b.txt': 'b\n' });
      const two = f.branch('pr-2', { 'c.txt': 'c\n' });
      const { result, manifest } = buildTrain(f, [f.member(1, one), f.member(2, two)]);
      assert.deepEqual(result.boarded, [1, 2]);
      assert.equal(manifest.carried, undefined);
    },
  },
  {
    command: 'build', state: 'carried', expect: 'a member listed after the one whose head holds it boards as carried, not "already on the train base"',
    run(f) {
      const { a2, b } = stackedPair(f);
      const { result, out, manifest } = buildTrain(f, [f.member(2, b), f.member(1, a2, { bump: 'minor' })]);
      assert.equal(result.ok, true, JSON.stringify(result));
      assert.deepEqual(result.boarded, [2]);
      assert.deepEqual(result.ejected, []);
      assert.deepEqual(result.carried, [1]);
      assert.deepEqual(carriedOf(manifest), [CARRIED_BY(1, 2)]);
      assert.equal(manifest.carried[0].head, a2);
      assert.equal(result.level, 'minor', 'the carried member counts in the bump level');
      assert.equal(f.git('show', `${result.head}:VERSION`), '1.1.0');
      verifies(f, out, result.head);
    },
  },
  {
    command: 'build', state: 'ejected, not contained', expect: 'ejected, its reason kept',
    run(f) {
      const one = f.branch('pr-1', { 'a.txt': 'one\nTWO from 1\nthree\n' });
      const clash = f.branch('pr-3', { 'a.txt': 'one\nTWO from 3\nthree\n' });
      const { result, manifest } = buildTrain(f, [f.member(1, one), f.member(3, clash)]);
      assert.deepEqual(result.boarded, [1]);
      assert.deepEqual(result.ejected.map(row => [row.pr, row.reason]), [[3, 'conflicts with the train; land it on its own, or rejoin once find --pr says its resolution carries or is reviewed']]);
      assert.equal(manifest.carried, undefined);
    },
  },
  {
    command: 'build', state: 'ejected, contained in member', expect: 'the train 1695 shape: moved to carried, Bump: minor, its Refs and UAT lines in the body',
    run(f) {
      const { a, b } = stowedPair(f);
      const { result, out, manifest } = buildTrain(f, [f.member(1, a, { bump: 'minor', links: ['Closes #101'] }), f.member(2, b, { links: ['Refs #102'] })]);
      assert.equal(result.ok, true, JSON.stringify(result));
      assert.deepEqual(result.boarded, [2]);
      assert.deepEqual(result.ejected, [], 'main listed #1 as ejected while #2 carried it');
      assert.deepEqual(carriedOf(manifest), [CARRIED_BY(1, 2)]);
      assert.equal(result.level, 'minor');
      const text = train.body(train.checkManifest(manifest));
      assert.match(text, /^Bump: minor$/m, 'main wrote Bump: patch');
      assert.match(text, /^Closes #101 \(member #1, UAT: NOT_REQUIRED\)$/m);
      assert.match(text, /^Refs #102 \(member #2, UAT: NOT_REQUIRED\)$/m);
      assert.match(text, /^UAT: NOT_REQUIRED \(no member needs an owner test: #2, #1\)$/m);
      assert.match(text, new RegExp(`^\\| #1 \\| \`${a}\` \\| NORMAL \\| minor \\| G2 PASS report for 1 \\(carried by #2: its head holds #1's\\) \\|$`, 'm'));
      assert.doesNotMatch(text, /### Ejected/);
      assert.deepEqual(require('../../skills/github-program-reconciler/scripts/issue-closure.cjs').mergeTrainMembers(text), [1, 2], 'the closure check reads the carried row as a member');
      verifies(f, out, result.head);
    },
  },
  {
    command: 'build', state: 'ejected after boarding (#993 dependant)', expect: 'a pull request built on a member ejected from a landed train, without its eject revert, is ejected; verify refuses it',
    run(f) {
      const one = f.branch('pr-1', { 'b.txt': 'b\n' });
      const two = f.branch('pr-2', { 'c.txt': 'c\n' });
      const first = built(f, [f.member(1, one), f.member(2, two)]);
      const ejected = run(f, 'eject', '--manifest', first.out, '--branch', 'toolkit-train/one', '--pr', '2', '--reason', 'failed review', '--main', 'main');
      assert.equal(ejected.ok, true, JSON.stringify(ejected));
      const revert = ejected.reverts.find(entry => entry.of !== first.result.head).commit;
      f.git('merge', '--quiet', '--no-ff', '--no-edit', 'toolkit-train/one');
      // #5 is built on #2's branch, so it holds #2's ejected head but not the eject revert main holds.
      const dependant = commitOn(f, 'pr-5', two, { 'e.txt': 'e\n' });
      const { result } = buildTrain(f, [f.member(5, dependant)], { name: 'later' });
      assert.deepEqual(result.boarded, [], 'main boarded #5 and landed it without #2\'s change');
      assert.match(result.ejected[0].reason, new RegExp(`^it holds ${two.slice(0, 12)} of #2, ejected from an earlier train by ${revert.slice(0, 12)}, without that eject revert`));
      f.git('switch', '--quiet', '-C', 'by-hand', 'main');
      f.git('merge', '--quiet', '--no-ff', '--no-edit', dependant);
      f.git('switch', '--quiet', 'main');
      const byHand = run(f, 'verify', '--manifest', f.manifestFile({ members: [f.member(5, dependant, { bump: 'none' })], bump_command: 'none' }, 'by-hand.json'), '--head', 'by-hand', '--main', 'main');
      assert.ok(byHand.problems.some(problem => /^#5: it holds [0-9a-f]{12} of #2, ejected from an earlier train/.test(problem)), byHand.problems.join('\n'));
      // A pull request made from main after the landing holds the eject revert too, so it boards.
      const fresh = f.branch('pr-6', { 'f.txt': 'f\n' });
      assert.deepEqual(buildTrain(f, [f.member(6, fresh)], { name: 'fresh' }).result.boarded, [6]);
    },
  },
  {
    command: 'build', state: 'stowaway', expect: 'refuses, naming it and find --pr with it added; a member of the train it stacks on is no stowaway',
    run(f) {
      const { a1, a2, b } = stackedPair(f);
      const live = openPulls(f, 'stowaway', [[1, a2], [2, b]]);
      const refused = buildTrain(f, [f.member(2, b)], { live });
      assert.equal(refused.result.ok, false);
      assert.deepEqual(refused.result.problems, [`#1 is open and not on this train's manifest, but its head ${a2.slice(0, 12)} is inside the train (#2's head holds it): GitHub would mark it merged when the train lands without the train counting it. Run find with it added (node "${TRAIN}" find --pr 1,2 --out <file>), then build again; or move #2 off it`]);
      assert.equal(refused.manifest, null, 'nothing is written');
      assert.equal(f.git('branch', '--list', 'toolkit-train/one'), '', 'no train branch is made');
      // Listed, the same pull request boards as carried; a head this repository does not hold is outside the train.
      assert.equal(buildTrain(f, [f.member(2, b), f.member(1, a2)], { name: 'listed', live: openPulls(f, 'listed', [[1, a2], [2, b], [8, 'f'.repeat(40)]]) }).result.ok, true);
      // Another open pull request at an older commit of #1 is inside the train too.
      const older = buildTrain(f, [f.member(2, b), f.member(1, a2)], { name: 'older', live: openPulls(f, 'older', [[1, a2], [2, b], [7, a1]]) });
      assert.match(older.result.problems.join('\n'), new RegExp(`^#7 is open and not on this train's manifest, but its head ${a1.slice(0, 12)} is inside the train \\(#2's head holds it\\).*toolkit-merge-train\\.cjs" find --pr 1,2,7 --out <file>\\)`));
      // Stacked: train #50 holds #1, so #1 open at a head inside train #50 is that train's, not this one's.
      const first = buildTrain(f, [f.member(1, a2)], { name: 'front' });
      const z = f.branch('pr-3', { 'z.txt': 'z\n' });
      const stacked = buildTrain(f, [f.member(3, z), f.member(2, b)], { name: 'stacked', onto: first.result.head, live: openPulls(f, 'front-open', [[1, a2], [2, b], [3, z], [50, first.result.head, `## Merge train\n\n| Member | Reviewed head | Tier | Bump | Review |\n|---|---|---|---|---|\n| #1 | \`${a2}\` | NORMAL | patch | x |\n`]]) });
      assert.equal(stacked.result.ok, true, JSON.stringify(stacked.result));
      assert.deepEqual(stacked.result.boarded, [3, 2]);
      // Unreadable open pull requests refuse: build never guesses that none is inside.
      const offline = buildTrain(f, [f.member(2, b), f.member(1, a2)], { name: 'offline', live: openPulls(f, 'broken', []).replace(/broken\.json$/, 'missing.json') });
      assert.equal(offline.result.ok, false);
      assert.match(offline.result.problems[0], /^could not read the open pull requests to check for unlisted ones inside the train \(.+\): build again online$/);
    },
  },
  {
    command: 'build', state: 'on main', expect: 'ejected as already on main, owed "already landed"',
    run(f) {
      const landed = f.branch('pr-1', { 'b.txt': 'b\n' });
      f.git('merge', '--quiet', '--no-ff', '--no-edit', landed);
      const two = f.branch('pr-2', { 'c.txt': 'c\n' });
      const { result } = buildTrain(f, [f.member(1, landed), f.member(2, two)]);
      assert.deepEqual(result.boarded, [2]);
      assert.deepEqual(result.ejected.map(row => [row.pr, row.reason]), [[1, 'already on main']]);
      assert.deepEqual(result.next, ['#1: already landed; record it and drop it from the queue (already on main)']);
    },
  },
  {
    command: 'join', state: 'carried', expect: 'a joiner contained in a joined one is carried',
    run(f) {
      const one = f.branch('pr-1', { 'x.txt': 'x\n' });
      const first = built(f, [f.member(1, one)]);
      const { a2, b } = stackedPair(f);
      const add = f.manifestFile({ join: { pr: 50, branch: 'toolkit-train/one', head: first.result.head }, members: [f.member(2, b), f.member(3, a2, { bump: 'minor' })] }, 'add.json');
      const joined = run(f, 'join', '--manifest', first.out, '--add', add, '--main', 'main', '--live', f.noTrains);
      assert.equal(joined.ok, true, JSON.stringify(joined));
      assert.deepEqual(joined.joined, [2]);
      assert.deepEqual(joined.carried, [3]);
      assert.deepEqual(joined.dropped, [], 'main dropped #3 as already on the train');
      const manifest = read(first.out);
      assert.deepEqual(prs(manifest.members), [1, 2]);
      assert.deepEqual(carriedOf(manifest), [CARRIED_BY(3, 2)]);
      assert.equal(f.git('show', `${joined.head}:VERSION`), '1.1.0', 'the carried minor counts in the re-bump');
      verifies(f, first.out, joined.head);
    },
  },
  {
    command: 'join', state: 'ejected, contained in member', expect: 'a conflicting joiner a later joiner holds is carried, and closes the train to no one',
    run(f) {
      const one = f.branch('pr-1', { 'a.txt': 'one\nTWO from 1\nthree\n' });
      const first = built(f, [f.member(1, one)]);
      const a = f.branch('pr-3', { 'a.txt': 'one\nTWO from 3\nthree\n' });
      const b = mergedOn(f, 'pr-4', a, one, { 'a.txt': 'one\nTWO from 1 and 3\nthree\n' });
      const add = f.manifestFile({ join: { pr: 50, branch: 'toolkit-train/one', head: first.result.head }, members: [f.member(3, a), f.member(4, b)] }, 'add.json');
      const joined = run(f, 'join', '--manifest', first.out, '--add', add, '--main', 'main', '--live', f.noTrains);
      assert.equal(joined.ok, true, JSON.stringify(joined));
      assert.deepEqual(joined.joined, [4]);
      assert.deepEqual(joined.carried, [3]);
      assert.deepEqual(joined.dropped, []);
      assert.doesNotMatch(joined.next.join('\n'), /takes no more joiners/, 'a carried joiner is no failed boarding');
      assert.deepEqual(carriedOf(read(first.out)), [CARRIED_BY(3, 4)]);
      verifies(f, first.out, joined.head);
    },
  },
  {
    command: 'join', state: 'stowaway', expect: 'refuses, naming it; the train is left as it was',
    run(f) {
      const one = f.branch('pr-1', { 'x.txt': 'x\n' });
      const first = built(f, [f.member(1, one)]);
      const { a2, b } = stackedPair(f);
      const add = f.manifestFile({ join: { pr: 50, branch: 'toolkit-train/one', head: first.result.head }, members: [f.member(2, b)] }, 'add.json');
      const joined = run(f, 'join', '--manifest', first.out, '--add', add, '--main', 'main', '--live', openPulls(f, 'open', [[9, a2], [2, b]]));
      assert.equal(joined.ok, false);
      assert.match(joined.problems.join('\n'), new RegExp(`#9 is open and not on this train's manifest, but its head ${a2.slice(0, 12)} is inside the train \\(#2's head holds it\\).*find --pr 1,2,9`));
      assert.equal(f.git('rev-parse', 'toolkit-train/one'), first.result.head);
      assert.deepEqual(prs(read(first.out).members), [1]);
    },
  },
  {
    command: 'join', state: 'on main', expect: 'dropped as already on main',
    run(f) {
      const landed = f.branch('pr-3', { 'm.txt': 'm\n' });
      f.git('merge', '--quiet', '--no-ff', '--no-edit', landed);
      const one = f.branch('pr-1', { 'x.txt': 'x\n' });
      const first = built(f, [f.member(1, one)]);
      const add = f.manifestFile({ join: { pr: 50, branch: 'toolkit-train/one', head: first.result.head }, members: [f.member(3, landed)] }, 'add.json');
      const joined = run(f, 'join', '--manifest', first.out, '--add', add, '--main', 'main', '--live', f.noTrains);
      assert.equal(joined.ok, false);
      assert.deepEqual(joined.dropped.map(row => [row.pr, row.reason]), [[3, 'already on main']]);
    },
  },
  {
    command: 'eject', state: 'carrier or carried', expect: 'refused, the branch and manifest left as they were',
    run(f) {
      const { a2, b } = stackedPair(f);
      const c = f.branch('pr-3', { 'c.txt': 'c\n' });
      const { result, out } = buildTrain(f, [f.member(3, c), f.member(2, b), f.member(1, a2)]);
      assert.deepEqual(result.boarded, [3, 2]);
      const before = { head: f.git('rev-parse', 'toolkit-train/one'), manifest: read(out) };
      const carrier = run(f, 'eject', '--manifest', out, '--branch', 'toolkit-train/one', '--pr', '2', '--reason', 'red CI', '--main', 'main');
      assert.equal(carrier.ok, false);
      assert.deepEqual(carrier.problems, ['#2 carries #1 (its head holds #1\'s), and a carried pull request leaves only with its carrier: rebuild the train without #2 and #1']);
      assert.throws(() => run(f, 'eject', '--manifest', out, '--branch', 'toolkit-train/one', '--pr', '1', '--reason', 'red CI', '--main', 'main'),
        error => error.code === 1 && error.message === '#1 is carried by #2 (#2\'s head holds it), so it leaves only with its carrier: rebuild the train without #2 and #1');
      assert.equal(f.git('rev-parse', 'toolkit-train/one'), before.head);
      assert.deepEqual(read(out), before.manifest);
      // The member that carries nothing still ejects.
      assert.equal(run(f, 'eject', '--manifest', out, '--branch', 'toolkit-train/one', '--pr', '3', '--reason', 'red CI', '--main', 'main').ok, true);
      assert.deepEqual(carriedOf(read(out)), [CARRIED_BY(1, 2)]);
    },
  },
  {
    command: 'catchup', state: 'carried', expect: 'kept: a stacked train carrying a member catches up and verifies, bumping at its level',
    run(f) {
      const one = f.branch('pr-5', { 'x.txt': 'x\n' });
      const front = built(f, [f.member(5, one)]);
      const { a2, b } = stackedPair(f);
      const stacked = buildTrain(f, [f.member(2, b), f.member(1, a2, { bump: 'minor' })], { name: 'two', onto: front.result.head, live: front.open });
      assert.deepEqual(carriedOf(stacked.manifest), [CARRIED_BY(1, 2)]);
      f.git('merge', '--quiet', '--no-ff', '--no-edit', 'toolkit-train/one');
      const caught = run(f, 'catchup', '--manifest', stacked.out, '--branch', 'toolkit-train/two', '--main', 'main');
      assert.equal(caught.ok, true, JSON.stringify(caught));
      assert.equal(caught.level, 'minor');
      assert.deepEqual(carriedOf(read(stacked.out)), [CARRIED_BY(1, 2)]);
      assert.equal(f.git('show', `${caught.head}:VERSION`), '1.1.0');
      verifies(f, stacked.out, caught.head);
    },
  },
];

for (const row of ROWS) {
  test(`${row.command} x ${row.state}: ${row.expect}`, t => row.run(fixture(t)));
}
