'use strict';

// What the open-PR cap counts (landing-route.cjs openPrLoad, the owner's pick 1A of INT-TK421-1644):
// every open task PR (drafts, PRs waiting on the owner's merge and held PRs included) plus each G1 build
// with no PR yet; trains, dependency updates, bot PRs, automation branches and forks never count. Rows
// follow the G0 plan's closure matrix M2 (evidence/g0-1030-cap/PLAN.md). Red on the parent: nothing
// counted open task work, and landing-route.cjs had no openPrLoad or buildRefusal.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const ROOT = process.env.A2A_SOURCE_ROOT || path.resolve(__dirname, '../..');
const route = require(path.join(ROOT, 'skills/github-program-reconciler/scripts/landing-route.cjs'));
const FIND = args => new (require('../scripts/toolkit-landing-commands.cjs').LandingCommands)().train('find', args);

const REPOSITORY = 'acme/app';
const BOT = /(?:\[bot\]$|^app\/)/i;
const isBot = author => BOT.test(author);
const pr = (number, extra = {}) => ({ number, state: 'OPEN', branch: `task/${number}`, author: 'owner', head_repo: REPOSITORY, train: [], draft: false, ...extra });
const load = (open, builds = []) => route.openPrLoad({ open, builds, repository: REPOSITORY, isBot });

test('M2: each PR or task shape counts or not', () => {
  const rows = [
    [1, 'open task PR, ready', [pr(1)], [], [1], []],
    [2, 'draft task PR', [pr(2, { draft: true })], [], [2], []],
    [3, 'task PR waiting on the owner\'s merge card (no different on the list)', [pr(3, { auto_merge: false })], [], [3], []],
    [4, 'task PR held on purpose', [pr(4)], [], [4], []],
    [5, 'train PR: its members count once each', [pr(5, { branch: 'toolkit/merge-train-6', train: [{ pr: 6 }, { pr: 7 }] }), pr(6), pr(7)], [], [6, 7], []],
    [6, 'a member carried inside another member\'s head, both open', [pr(8), pr(9)], [], [8, 9], []],
    [7, 'dependency update', [pr(10, { author: 'dependabot[bot]', branch: 'dependabot/npm/x' }), pr(11, { author: 'app/dependabot' }), pr(12, { author: 'renovate[bot]' })], [], [], []],
    [8, 'programme file update', [pr(13, { branch: `toolkit/programme-update-${'a'.repeat(32)}` })], [], [], []],
    [9, 'shard timings refresh', [pr(14, { branch: 'toolkit/shard-timings-a84380d', author: 'app/acme-governance' })], [], [], []],
    [10, 'source watch (a bot\'s)', [pr(15, { branch: 'source-watch/review-active-third-party-updates', author: 'app/github-actions' })], [], [], []],
    [11, 'fork head, or a head repository that is gone', [pr(16, { head_repo: 'someone/app' }), pr(17, { head_repo: null })], [], [], []],
    [12, 'stacked task PR on another PR\'s branch', [pr(18, { base: 'task/1' })], [], [18], []],
    [13, 'live G1 with no open PR', [], [{ issue: 50, prs: [] }], [], [50]],
    [14, 'live G1 whose open PR claims it', [pr(19)], [{ issue: 51, prs: [19] }], [19], []],
    [16, 'branches that only look like automation still count', [pr(20, { branch: 'toolkit/programme-update-x' }), pr(21, { branch: 'toolkit/shard-timings-a84380d1' }), pr(22, { branch: 'source-watch/x' })], [], [20, 21, 22], []],
    [17, 'a closed or merged PR on the list never counts', [pr(23, { state: 'MERGED' }), pr(24, { state: 'CLOSED' })], [], [], []],
    [18, 'a build whose only PR is not counted (a bot\'s) still counts', [pr(25, { author: 'app/x' })], [{ issue: 52, prs: [25] }], [], [52]],
    [19, 'a fork that carries a member table is no train of ours, and no task PR either', [pr(26, { head_repo: 'someone/app', train: [{ pr: 1 }] })], [], [], []],
  ];
  for (const [row, what, open, builds, prs, waiting] of rows) {
    const got = load(open, builds);
    assert.deepEqual({ prs: got.prs, builds: got.builds, count: got.count }, { prs, builds: waiting, count: prs.length + waiting.length }, `row ${row}: ${what}`);
  }
  // Row 15 (a task with a live G0 or G2 only) is no build: the reader passes only live G1s
  // (programme-build-cap.test.cjs covers it through assign).
  assert.throws(() => route.openPrLoad({ open: [], builds: [], repository: REPOSITORY }), TypeError, 'a missing bot test fails loudly');
});

test('replay: the open PR list of 8 Dec 2026 (branch, author kind and draft flag only) is far over the cap', () => {
  // Public metadata of the 21 open PRs then: 17 task PRs, a train, a programme file update, the shard
  // timings refresh and the source watch PR.
  const owner = 'owner';
  const open = [
    pr(1903, { branch: 'toolkit/programme-update-4c1adc9b11225c9a3e72ec1384c838f6', author: owner }),
    pr(1902, { branch: 'toolkit/merge-train-1901', author: owner, train: [{ pr: 1901 }] }),
    pr(1901, { branch: 'toolkit/shard-timings-a84380d', author: 'app/acme-governance' }),
    ...[[1900, 'claude/g1-1005-p2-spelled-git-words'], [1899, 'claude/g1-1451-s2'], [1898, 'toolkit/1677-harness-fence'], [1894, 'claude/g1-1302-s2-7adbb2'],
      [1893, 'claude/g1-466-s4-reader-followups'], [1892, 'claude/1808-s3-one-archive-writer'], [1891, 'toolkit/1808-s6-freeze-held-reasons'], [1890, 'claude/g1-1585-polish14'],
      [1889, 'claude/g1-1546-s4-auto-merge-wait'], [1888, 'toolkit/1808-s2-pick-rows'], [1887, 'claude/g1-1321-a'], [1885, 'claude/g1-1808-s7-train-consume'],
      [1884, 'toolkit/1321-d-delta-vets'], [1883, 'claude/g1-1336-s2-truthstone'], [1877, 'claude/g1-1467-r2-owed-records'], [1866, 'claude/g1-1293-s1-08f519'],
      [1685, 'claude/1599-binding-min-toolkit']].map(([number, branch]) => pr(number, { branch, author: owner })),
    pr(1832, { branch: 'source-watch/review-active-third-party-updates', author: 'app/github-actions' }),
  ];
  const got = load(open, [{ issue: 1030, prs: [] }]);
  assert.equal(got.prs.length, 17);
  assert.equal(got.count, 18, 'plus one build with no PR yet');
  const refusal = route.buildRefusal({ findStep: FIND, load: got, ready: [] });
  assert.equal(refusal.code, 'OPEN_PR_CAP');
  assert.match(refusal.message, /^G1 build not assigned: open task work is 18 of 8 \(PRs #1685, #1866, .*, #1900; builds with no PR yet on #1030\), at the cap, so new builds wait until it drops below 8\./);
});

test('buildRefusal: null under the cap with nothing ready; LAND_FIRST names every ready PR first, with the load beside it', () => {
  const under = { count: 7, prs: [1, 2, 3, 4, 5, 6, 7], builds: [] };
  assert.equal(route.buildRefusal({ findStep: FIND, load: under, ready: [] }), null);
  const landing = route.buildRefusal({ findStep: FIND, load: under, ready: [{ number: 3, head: 'a'.repeat(40) }, { number: 5, head: 'b'.repeat(40) }] });
  assert.equal(landing.code, 'LAND_FIRST');
  // The installed copy by its absolute path, with the file find writes (it refuses without one), never
  // the checkout's repo/scripts path, which runs only inside the Toolkit repository.
  assert.match(landing.message, /#3, #5 wait to land: #3 at aaaaaaa \(`node "[^"`]+\/repo\/scripts\/toolkit-merge-train\.cjs" find --pr 3 --out <file>`\), #5 at bbbbbbb/);
  assert.doesNotMatch(landing.message, /node repo\/scripts\//);
  const both = route.buildRefusal({ findStep: FIND, load: { count: 9, prs: [1, 2, 3, 4, 5, 6, 7, 8, 9], builds: [] }, ready: [{ number: 3, head: 'a'.repeat(40) }] });
  assert.equal(both.code, 'LAND_FIRST');
  assert.match(both.message, /Open task work is 9 of 8 \(PRs #1, .*#9\), at the cap, so new builds also wait for that to drop\./);
  assert.equal(route.buildRefusal({ findStep: FIND, load: { count: 8, prs: [], builds: [1, 2, 3, 4, 5, 6, 7, 8] } }).code, 'OPEN_PR_CAP', 'exactly 8 is at the cap');
  // Leftover gates on finished tasks never make a hold by themselves, and a hold names them.
  assert.equal(route.buildRefusal({ findStep: FIND, load: under, skipped: [40, 41, 42] }), null);
  const load = { count: 8, prs: [1, 2, 3, 4, 5, 6], builds: [7, 8] };
  const named = route.buildRefusal({ findStep: FIND, load, skipped: [40, 41], interruptStep: 'node "/t/programme.cjs" interrupt --issue <n> --reason <why>' });
  assert.match(named.message, /\(PRs #1, .*#6; builds with no PR yet on #7, #8; not counted: G1 gates left live on finished tasks #40, #41\), at the cap/);
  assert.match(named.message, /cleared with `node "\/t\/programme\.cjs" interrupt --issue <n> --reason <why>`\./);
  assert.doesNotMatch(route.buildRefusal({ findStep: FIND, load }).message, /cleared with/, 'no step given, none named');
  // A find step it would print but was not given fails loudly, never a checkout path in its place.
  assert.throws(() => route.buildRefusal({ load }), /findStep/);
  assert.throws(() => route.loadReport({ load: under, ready: [{ number: 3 }] }), /findStep/);
});

test('the automation branches match the branches their writers open, whole', () => {
  const proposal = fs.readFileSync(path.join(ROOT, 'repo/scripts/toolkit-governance-proposal.cjs'), 'utf8');
  const update = /const UPDATE_BRANCH = (\/.+\/);/.exec(proposal);
  assert.ok(update, 'toolkit-governance-proposal.cjs names its UPDATE_BRANCH');
  assert.equal(route.AUTOMATION_BRANCHES[0].toString(), update[1], 'the programme file update branch');
  const { REFRESH_BRANCH_PREFIX } = require(path.join(ROOT, 'repo/scripts/refresh-shard-timings.cjs'));
  const shards = fs.readFileSync(path.join(ROOT, 'repo/scripts/refresh-shard-timings.cjs'), 'utf8');
  assert.match(shards, /const branch = `toolkit\/shard-timings-\$\{run\.headSha\.slice\(0, 7\)\}`;/, 'the refresh names its branch by a 7-character head');
  assert.equal(route.AUTOMATION_BRANCHES[1].test(`${REFRESH_BRANCH_PREFIX}${'f'.repeat(7)}`), true);
});

// loadReport (G0 plan slice S2): the load line the merge train's `load` and `find` print and the
// controller check shows. Its `wait` is exactly buildRefusal's answer, so the line and assign never
// disagree. Red on the parent: landing-route.cjs had no loadReport.
test('S2 loadReport: wait matches buildRefusal at every load and ready count, and the line names what counts', () => {
  for (let count = 0; count <= route.OPEN_PR_CAP + 2; count += 1) {
    for (const ready of [[], [{ number: 7, head: 'a'.repeat(40) }]]) {
      const loaded = { count, prs: Array.from({ length: count }, (_, index) => index + 1), builds: [] };
      const report = route.loadReport({ findStep: FIND, load: loaded, ready });
      assert.equal(report.wait, route.buildRefusal({ findStep: FIND, load: loaded, ready }) !== null, `${count} open, ${ready.length} ready`);
      assert.match(report.line, new RegExp(`^Open task work: ${count} of ${route.OPEN_PR_CAP} `));
    }
  }
  const report = route.loadReport({ findStep: FIND, load: { count: 3, prs: [4], builds: [9, 11] }, ready: [{ number: 4, head: 'b'.repeat(40) }], skipped: [2] });
  assert.equal(report.line, 'Open task work: 3 of 8 (1 PR #4, 2 builds with no PR yet on #9, #11; not counted: G1 gates left live on finished tasks #2); new builds wait (1 ready PR #4 waits to land first)');
  assert.equal(report.steps.length, 1);
  assert.match(report.steps[0], /^#4 at bbbbbbb is ready to land: node "[^"]+\/repo\/scripts\/toolkit-merge-train\.cjs" find --pr 4 --out <file>$/);
  assert.deepEqual(report.ready, [{ number: 4, head: 'b'.repeat(40) }]);
  assert.equal(route.loadReport({ findStep: FIND, load: { count: 9, prs: [1, 2, 3, 4, 5, 6, 7, 8, 9], builds: [] }, ready: [{ number: 1 }, { number: 2 }] }).line,
    'Open task work: 9 of 8 (9 PRs #1, #2, #3, #4, #5, #6, #7, #8, #9, 0 builds with no PR yet); new builds wait (2 ready PRs #1, #2 wait to land first; at the cap, until it drops below 8)');
  assert.equal(route.loadReport({ findStep: FIND, load: { count: 0, prs: [], builds: [] } }).line, 'Open task work: 0 of 8 (0 PRs, 0 builds with no PR yet); new builds may start');
});
// G2 round 1 L3 (PR 1933): the load line itself names every ready PR, so a reader that shows only the
// line (the controller check keeps three detail lines unless --expand) still names each one. Red on
// 0ba541a: the line said only "5 ready PRs wait to land first".
test('S2 fix 1 L3: the load line names every ready PR, more than three included', () => {
  const ready = [3, 5, 8, 13, 21].map(number => ({ number, head: String(number).padStart(40, 'a') }));
  const report = route.loadReport({ findStep: FIND, load: { count: 5, prs: [3, 5, 8, 13, 21], builds: [] }, ready });
  assert.equal(report.line, 'Open task work: 5 of 8 (5 PRs #3, #5, #8, #13, #21, 0 builds with no PR yet); new builds wait (5 ready PRs #3, #5, #8, #13, #21 wait to land first)');
  assert.equal(report.steps.length, 5);
});
