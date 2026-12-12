'use strict';

// The owner's landing rule (INT-TK421-1443 and -1444), decided in one place
// (skills/github-program-reconciler/scripts/landing-route.cjs) and followed by `find`: main free and one
// ready merges alone; two or more ready go as one train; a pull request ready while main is busy starts a
// train and later ready ones board it; a lone landing still in CI counts as main busy, so the ready ones
// wait and start the next train once it merges (owner answer A, INT-TK421-1446); a boarding that turned
// the train red or conflicted closes that train to joiners, so the next ready ones start the next train.
// Red on the parent (67b33a5): with a lone landing in CI, find said "merge #2 alone" or built a train on
// the old main (the 29 Nov version fight), and a train with an ejected member still took joiners.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const train = require('../scripts/toolkit-merge-train.cjs');
const { fixture } = require('./support/merge-train-fixture.cjs');
const checkFacts = require('./support/check-facts.cjs');
const { TRAIN_CAP, failedBoarding, landingRoute } = require('../../skills/github-program-reconciler/scripts/landing-route.cjs');

const VERSION_FILE = 'repo/contracts/toolkit-local-bridge/version.json';
const G2_STAMP = 'Route: host-verified opus-5.5/xhigh pin=owner-claude/opus';
const G1_STAMP = 'Route: host-verified opus-5.5/high pin=owner-claude/BUILDER';
const green = [{ id: 1, name: 'validate', status: 'completed', conclusion: 'success' }];
const running = [{ id: 9, name: 'validate', status: 'in_progress', conclusion: null }];
const sha = n => n.toString(16).padStart(40, 'a');
const EJECTED_LINE = `Ejected: #7 at \`${sha(7).slice(0, 12)}\` (failed CI); its boarding is reverted by \`${sha(8).slice(0, 12)}\`, so it does not land with this train.`;
const CONFLICT_TABLE = ['### Ejected', '', 'These did not board.', '', '| Pull request | Head | Reason | Next step |', '|---|---|---|---|',
  `| #7 | \`${sha(7)}\` | conflicts with the train | once this train lands, its builder merges main into #7's branch |`].join('\n');

// find's --live facts: ready pull requests (G2 PASS at their head, green), lone landings (open, carrying
// version.json, their checks as given) and open train pull requests (an extra body tail for ejections).
function facts(f, { ready = [], lone = [], trains = [], main = green }) {
  const pulls = ready.map(number => ({ number, draft: false, user: { login: 'example-builder' }, base: { ref: 'main' }, head: { sha: sha(number) }, body: `Change ${number}.\n\n${G1_STAMP}\nBump: patch\nUAT: NOT_REQUIRED (internal)\n\nRefs #${number + 100}` }));
  for (const [number] of lone) pulls.push({ number, draft: false, user: { login: 'example-builder' }, base: { ref: 'main' }, head: { sha: sha(number) }, body: `Landing ${number} alone.\n\nBump: minor\nUAT: NOT_REQUIRED (internal)` });
  for (const entry of trains) {
    const table = entry.members.map(pr => `| #${pr} | \`${sha(pr)}\` | NORMAL | patch | x |`).join('\n');
    pulls.push({ number: entry.pr, draft: false, user: { login: 'example-builder' }, base: { ref: entry.base || 'main' }, head: { ref: entry.branch, sha: sha(entry.pr), repo: { full_name: 'example/repo' } },
      body: `## Merge train\n\n| Member | Reviewed head | Tier | Bump | Review |\n|---|---|---|---|---|\n${table}\n\n${entry.tail || ''}\n` });
  }
  const file = path.join(f.root, `facts-${Math.random().toString(16).slice(2)}.json`);
  fs.writeFileSync(file, JSON.stringify({
    default_branch: 'main', viewer: 'example-builder', pulls, ...checkFacts.live(null, main),
    comments: Object.fromEntries(ready.map(number => [number, [{ body: `Toolkit-G2: PASS ${sha(number)} tier=NORMAL\n${G2_STAMP}\nLows: 0\nMediums: 0`, user: { login: 'example-builder' }, author_association: 'OWNER', created_at: '2026-11-30T00:01:00Z' }]])),
    ...checkFacts.liveAll([...ready.map(number => [sha(number), green]), ...lone.map(([number, checks]) => [sha(number), checks])]),
    files: Object.fromEntries([...ready.map(number => [number, [`f${number}.txt`]]), ...lone.map(([number]) => [number, [VERSION_FILE, `f${number}.txt`]])]),
  }));
  return file;
}
const find = (f, live, extra = []) => {
  const out = path.join(f.root, `found-${Math.random().toString(16).slice(2)}.json`);
  const result = train.run(['find', '--out', out, '--live', live, ...extra], f.repo, f.opts);
  return { result, manifest: result.written ? JSON.parse(fs.readFileSync(out, 'utf8')) : null };
};

const FRONT = { pr: 50, branch: 'toolkit-train/one', members: [1] };
const BEHIND = { pr: 51, branch: 'toolkit-train/two', base: 'toolkit-train/one', members: [11] };

test('S1.1 a lone landing still in CI: one ready pull request waits for it instead of merging alone', t => {
  const f = fixture(t);
  const { result } = find(f, facts(f, { ready: [2], lone: [[3, running]] }));
  assert.equal(result.written, false, JSON.stringify(result));
  assert.equal(result.landing, '#3');
  assert.deepEqual(result.ready, ['#2']);
  assert.deepEqual(result.next, ['#3 is landing alone (it carries its own version bump and its CI is running): #2 starts the next train once it merges; run find again then']);
  assert.doesNotMatch(result.next.join('\n'), /merge #2 alone/);
});

test('S1.2 a lone landing still in CI: two ready pull requests both wait, and no train is built on the old main', t => {
  const f = fixture(t);
  const { result } = find(f, facts(f, { ready: [2, 4], lone: [[3, running]] }));
  assert.equal(result.written, false, JSON.stringify(result));
  assert.deepEqual(result.ready, ['#2', '#4']);
  assert.match(result.next[0], /^#3 is landing alone .*: #2, #4 start the next train once it merges; run find again then$/);
});

test('S1.3 a lone landing whose checks are done counts as main free: one ready pull request merges alone', t => {
  const f = fixture(t);
  const { result } = find(f, facts(f, { ready: [2], lone: [[3, green]] }));
  assert.equal(result.written, false);
  assert.equal(result.landing, undefined);
  assert.equal(result.next.length, 1);
  // Under task auto-merge the eligibility check for that exact head comes before the merge.
  assert.match(result.next[0], /^merge #2 alone at [0-9a-f]{12}, in this repository's folder\. With task auto-merge on, first save its body to a file .* then run node "[^"]+\/repo\/scripts\/toolkit-auto-merge-eligible\.cjs" --base origin\/main --head [0-9a-f]{40} --body-file <file holding its body>; on exit 0 run gh pr merge 2 --merge --match-head-commit [0-9a-f]{40} with no ask/);
  assert.match(result.next[0], /: one ready pull request makes no train while nothing is landing$/);
  // A bump pull request whose CI never started holds nothing either.
  assert.match(find(f, facts(f, { ready: [2], lone: [[3, []]] })).result.next[0], /^merge #2 alone/);
});

test('S1.4 a front train with an Ejected: line takes no joiners while main\'s checks run: the ready one stacks onto it', t => {
  const f = fixture(t);
  const { result, manifest } = find(f, facts(f, { ready: [2], trains: [{ ...FRONT, tail: EJECTED_LINE }], main: running }));
  assert.equal(result.written, true, JSON.stringify(result));
  assert.equal(manifest.join, undefined);
  assert.deepEqual(manifest.onto, { pr: 50, branch: 'toolkit-train/one', head: sha(50) });
  assert.match(result.next[0], /^train #50 had a failed boarding \(its body, or a comment on it, records an ejected or conflicting member\), so it takes no more joiners and lands with the rest: this starts the next train behind it$/);
});

test('S1.5 a front train with a conflict row under ### Ejected takes no joiners either', t => {
  const f = fixture(t);
  const { manifest } = find(f, facts(f, { ready: [2], trains: [{ ...FRONT, tail: CONFLICT_TABLE }], main: running }));
  assert.equal(manifest.join, undefined);
  assert.equal(manifest.onto.pr, 50);
  // A row for a member already on main is no failed boarding.
  assert.equal(failedBoarding(CONFLICT_TABLE.replace('conflicts with the train', 'already on the train base')), false);
  assert.equal(failedBoarding('## Merge train\n\nEjected lines live elsewhere.'), false);
  assert.equal(failedBoarding(EJECTED_LINE), true);
});

// S1.6: the closure matrix (G0 plan, S1 landing route: main state x train chain x ready count). Each row
// runs through landingRoute and through find --live, and the two agree.
const FULL = { ...FRONT, members: [1, 12, 13, 14, 15, 16, 17, 18, 19] };
const MATRIX = [
  { row: 'M1', main: green, trains: [], ready: [2], route: 'LAND_ALONE' },
  { row: 'M2', main: green, trains: [], ready: [2, 4], route: 'TRAIN_NEW' },
  { row: 'M3', main: running, trains: [], ready: [2], route: 'TRAIN_NEW' },
  { row: 'M4', main: running, trains: [], ready: [2, 4], route: 'TRAIN_NEW' },
  { row: 'M5', main: running, trains: [FRONT], ready: [2], route: 'JOIN', tip: 50 },
  { row: 'M6', main: green, trains: [FRONT], ready: [2], route: 'STACK_ONTO', tip: 50 },
  { row: 'M7', main: green, trains: [FRONT, BEHIND], ready: [2], route: 'JOIN', tip: 51 },
  { row: 'M8', main: running, trains: [{ ...FRONT, tail: EJECTED_LINE }], ready: [2], route: 'STACK_ONTO', tip: 50 },
  { row: 'M9', main: green, trains: [FRONT, { ...BEHIND, tail: CONFLICT_TABLE }], ready: [2], route: 'STACK_ONTO', tip: 51 },
  { row: 'M10', main: green, lone: [[3, running]], trains: [], ready: [2], route: 'WAIT_FOR', wait: 3 },
  { row: 'M11', main: running, lone: [[3, running]], trains: [], ready: [2, 4], route: 'WAIT_FOR', wait: 3 },
  { row: 'M12a', main: green, lone: [[3, green]], trains: [], ready: [2], route: 'LAND_ALONE' },
  { row: 'M12b', main: green, lone: [[3, green]], trains: [], ready: [2, 4], route: 'TRAIN_NEW' },
  { row: 'M13', main: running, trains: [FULL], ready: [2], route: 'JOIN', tip: 50, full: true },
  { row: 'M14', main: running, trains: [FRONT], ready: [], route: 'NONE' },
  { row: 'M16', main: running, lone: [[3, running]], trains: [FRONT], ready: [2], route: 'JOIN', tip: 50 },
];

test('S1.6 every row of the landing-route closure matrix routes as planned, in landingRoute and in find', t => {
  const f = fixture(t);
  for (const row of MATRIX) {
    const trains = row.trains.map(entry => ({ pr: entry.pr, branch: entry.branch, base: entry.base || 'main', head: sha(entry.pr), aboard: entry.members.length, closed: failedBoarding(entry.tail) }));
    const lone = (row.lone || []).filter(([, checks]) => checks.some(run => run.status !== 'completed')).map(([number]) => number);
    const plan = landingRoute({ branch: 'main', mainRunning: row.main === running, lone, trains, ready: row.ready, maxMembers: TRAIN_CAP });
    assert.equal(plan.route, row.route, `${row.row}: landingRoute`);
    assert.equal(plan.tip ? plan.tip.pr : undefined, row.tip, `${row.row}: the train it uses`);
    if (row.wait) assert.equal(plan.wait_for, row.wait, row.row);
    const { result, manifest } = find(f, facts(f, { ready: row.ready, lone: row.lone || [], trains: row.trains, main: row.main }));
    const seen = row.full ? (result.next[0].startsWith('train #50 is full') ? 'JOIN' : 'other')
      : !result.written ? (result.landing ? 'WAIT_FOR' : result.ready.length ? 'LAND_ALONE' : 'NONE')
        : manifest.join ? 'JOIN' : manifest.onto ? 'STACK_ONTO' : 'TRAIN_NEW';
    assert.equal(seen, row.route, `${row.row}: find ${JSON.stringify(result)}`);
    if (manifest && row.tip) assert.equal((manifest.join || manifest.onto).pr, row.tip, `${row.row}: find's train`);
    if (row.wait) assert.equal(result.landing, `#${row.wait}`, row.row);
  }
  // M15: trains off by the binding: find refuses, and each pull request merges alone.
  f.governed({ merge_train: 'off' });
  assert.throws(() => find(f, facts(f, { ready: [2, 4] })), /merge trains are off here/);
});

test('landingRoute: --next-train stacks instead of joining, a full train leaves the rest for the next one, and its input is checked', () => {
  const front = { pr: 50, branch: 'toolkit-train/one', base: 'main', head: sha(50), aboard: 5, closed: false };
  assert.equal(landingRoute({ branch: 'main', mainRunning: true, trains: [front], ready: [2], maxMembers: 6, nextTrain: true }).route, 'STACK_ONTO');
  const some = landingRoute({ branch: 'main', mainRunning: true, trains: [front], ready: [2, 4], maxMembers: 6 });
  assert.deepEqual([some.route, some.board, some.later], ['JOIN', [2], [4]]);
  const many = landingRoute({ branch: 'main', mainRunning: false, ready: [1, 2, 3, 4, 5, 6, 7], maxMembers: 6 });
  assert.deepEqual([many.route, many.board.length, many.later], ['TRAIN_NEW', 6, [7]]);
  assert.equal(landingRoute({ branch: 'main', lone: [9, 3], ready: [2], maxMembers: 6 }).wait_for, 3, 'the oldest lone landing');
  assert.throws(() => landingRoute({ branch: 'main', ready: [2] }), /needs a train cap/);
});
