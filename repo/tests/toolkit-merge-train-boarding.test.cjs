'use strict';

// G2 round 1 M1: a failed boarding closes the train to joiners the moment it happens, not once its body
// is edited. Red on 71d0453: a lone conflicting joiner left nothing in the manifest or body, so find kept
// routing the next ready pull request to JOIN; after an eject, the body is edited only once CI ends.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const train = require('../scripts/toolkit-merge-train.cjs');
const { fixture, built } = require('./support/merge-train-fixture.cjs');
const checkFacts = require('./support/check-facts.cjs');
const { asked } = require('./support/writer-permissions.cjs');
const { failedBoardings } = require('../../skills/github-program-reconciler/scripts/landing-route.cjs');
const { OwnAccount } = require('../../skills/github-program-reconciler/scripts/own-account.cjs');
const { userStateDirectory } = require('../scripts/toolkit-user-state.cjs');

const G2_STAMP = 'Route: host-verified opus-5.6/xhigh pin=owner-claude/opus';
const G1_STAMP = 'Route: host-verified opus-5.6/high pin=owner-claude/BUILDER';
const green = [{ id: 1, name: 'validate', status: 'completed', conclusion: 'success' }];
const running = [{ id: 9, name: 'validate', status: 'in_progress', conclusion: null }];
const sha = n => n.toString(16).padStart(40, 'a');
// The signed-in account (the --live `viewer`), which opens, reviews and trains every pull request here.
const ME = 'example-builder';

// find's --live facts with ready pull requests (G2 PASS at their head, green) and train #50 at `head`.
function liveWithTrain(f, head, ready) {
  const pulls = ready.map(number => ({ number, draft: false, user: { login: ME }, base: { ref: 'main' }, head: { sha: sha(number) }, body: `Change ${number}.\n\n${G1_STAMP}\nBump: patch\nUAT: NOT_REQUIRED (internal)\n\nRefs #${number + 100}` }));
  pulls.push({ number: 50, draft: false, user: { login: ME }, base: { ref: 'main' }, head: { ref: 'toolkit-train/one', sha: head, repo: { full_name: 'example/repo' } },
    body: `## Merge train\n\n| Member | Reviewed head | Tier | Bump | Review |\n|---|---|---|---|---|\n| #1 | \`${sha(1)}\` | NORMAL | patch | x |\n` });
  const file = path.join(f.root, `facts-${Math.random().toString(16).slice(2)}.json`);
  fs.writeFileSync(file, JSON.stringify({ default_branch: 'main', viewer: ME, pulls, ...checkFacts.live(null, running),
    comments: Object.fromEntries(ready.map(number => [number, [{ body: `Toolkit-G2: PASS ${sha(number)} tier=NORMAL\n${G2_STAMP}\nLows: 0\nMediums: 0`, user: { login: ME }, author_association: 'OWNER', created_at: '2026-11-30T00:01:00Z' }]])),
    ...checkFacts.liveAll(ready.map(number => [sha(number), green])),
    files: Object.fromEntries(ready.map(number => [number, [`f${number}.txt`]])) }));
  return file;
}
const noTrain = (f, ready) => {
  const file = liveWithTrain(f, sha(50), ready);
  const value = JSON.parse(fs.readFileSync(file, 'utf8'));
  value.pulls = value.pulls.filter(pull => pull.number !== 50);
  fs.writeFileSync(file, JSON.stringify(value));
  return file;
};
const find = (f, live) => {
  const out = path.join(f.root, `found-${Math.random().toString(16).slice(2)}.json`);
  const result = train.run(['find', '--out', out, '--live', live], f.repo, f.opts);
  return { result, manifest: result.written ? JSON.parse(fs.readFileSync(out, 'utf8')) : null };
};

test('M1 path 1: a lone joiner that conflicts closes the train at once; the manifest and body record it', t => {
  const f = fixture(t);
  const one = f.branch('pr-1', { 'b.txt': 'b\n' });
  const clash = f.branch('pr-3', { 'b.txt': 'other\n' });
  const first = built(f, [f.member(1, one)]);
  assert.equal(first.result.ok, true, JSON.stringify(first.result));
  // Before: the train takes joiners while main's checks run.
  assert.equal(find(f, liveWithTrain(f, first.result.head, [2])).manifest.join.pr, 50);
  const add = f.manifestFile({ join: { pr: 50, branch: 'toolkit-train/one', head: first.result.head }, members: [f.member(3, clash)] }, 'add.json');
  const joined = train.run(['join', '--manifest', first.out, '--add', add, '--main', 'main', '--live', f.noTrains], f.repo, f.opts);
  assert.equal(joined.ok, false);
  // find on this computer: the next ready pull request stacks behind it, though GitHub's body is unchanged.
  const after = find(f, liveWithTrain(f, first.result.head, [2]));
  assert.equal(after.manifest.join, undefined, 'find routes the next ready pull request behind the train, not onto it');
  assert.equal(after.manifest.onto.pr, 50);
  assert.match(joined.next.join('\n'), /train toolkit-train\/one takes no more joiners: post "Ejected: #3 at [0-9a-f]{12} \(conflicts with the train\); this train takes no more joiners\." as a comment on the train pull request now/);
  // The manifest now lists the dropped joiner, so the body carries it for every other reader.
  const manifest = JSON.parse(fs.readFileSync(first.out, 'utf8'));
  assert.deepEqual(manifest.ejected.map(row => [row.pr, row.reason]), [[3, 'conflicts with the train']]);
  assert.equal(failedBoardings(train.body(train.checkManifest(manifest))).length > 0, true);
  // The same drop again adds no second row.
  train.run(['join', '--manifest', first.out, '--add', add, '--main', 'main', '--live', f.noTrains], f.repo, f.opts);
  assert.equal(JSON.parse(fs.readFileSync(first.out, 'utf8')).ejected.length, 1);
});

test('M1 path 2: an eject after red CI closes the train at once, before its body is edited', t => {
  const f = fixture(t);
  const one = f.branch('pr-1', { 'b.txt': 'b\n' });
  const two = f.branch('pr-2', { 'c.txt': 'c\n' });
  const first = built(f, [f.member(1, one), f.member(2, two)]);
  assert.equal(first.result.ok, true, JSON.stringify(first.result));
  assert.equal(find(f, liveWithTrain(f, first.result.head, [4])).manifest.join.pr, 50);
  const out = train.run(['eject', '--manifest', first.out, '--branch', 'toolkit-train/one', '--pr', '2', '--reason', 'red CI', '--main', 'main'], f.repo, f.opts);
  assert.equal(out.ok, true, JSON.stringify(out));
  const after = find(f, liveWithTrain(f, out.head, [4]));
  assert.equal(after.manifest.join, undefined, 'find routes the next ready pull request behind the train, not onto it');
  assert.equal(after.manifest.onto.pr, 50);
  assert.match(out.closed, /takes no more joiners from now on/);
  // Once that train is gone, a later train on the same branch name starts open.
  find(f, noTrain(f, [4]));
  assert.equal(find(f, liveWithTrain(f, out.head, [4])).manifest.join.pr, 50);
});

// G2 Low on PR 1638 (R2-L1): the failed-boarding record lives on the computer that ejected, and the
// train body is not edited while its CI runs, so every other computer (find there, the sweep's
// attention) went on reading the train as open to joiners. The comment eject asks for closes it there.
test('R2-L1: on another computer, the posted Ejected comment closes the train; a non-writer one does not', t => {
  const f = fixture(t);
  const one = f.branch('pr-1', { 'b.txt': 'b\n' });
  const two = f.branch('pr-2', { 'c.txt': 'c\n' });
  const first = built(f, [f.member(1, one), f.member(2, two)]);
  const out = train.run(['eject', '--manifest', first.out, '--branch', 'toolkit-train/one', '--pr', '2', '--reason', 'red CI', '--main', 'main'], f.repo, f.opts);
  assert.equal(out.ok, true, JSON.stringify(out));
  assert.match(out.comment, /^Ejected: #2 at [0-9a-f]{12} \(red CI\); this train takes no more joiners\.$/);
  assert.match(out.closed, /post "Ejected: #2 at .*" as a comment on the train pull request now/);
  // Another computer: no local record of the eject.
  fs.rmSync(path.join(userStateDirectory(f.opts.registryOptions), 'merge-train', 'boarding-failures.json'), { force: true });
  const withComment = (association) => {
    const file = liveWithTrain(f, out.head, [4]);
    const value = JSON.parse(fs.readFileSync(file, 'utf8'));
    value.comments[50] = [{ body: out.comment, user: { login: ME }, author_association: association, created_at: '2026-11-30T00:02:00Z' }];
    value.permissions = { [ME]: 'read' };
    fs.writeFileSync(file, JSON.stringify(value));
    return file;
  };
  assert.equal(find(f, liveWithTrain(f, out.head, [4])).manifest.join.pr, 50, 'control: no record and no comment, the train still reads open');
  assert.equal(find(f, withComment('NONE')).manifest.join.pr, 50, 'a comment from an account that cannot write here counts for nothing');
  const after = find(f, withComment('OWNER'));
  assert.equal(after.manifest.join, undefined, 'the next ready pull request stacks behind the train');
  assert.equal(after.manifest.onto.pr, 50);
  // The same line read by the rule itself, in GraphQL's shape (the sweep's boarding read).
  const account = OwnAccount.of(ME);
  assert.equal(failedBoardings('', [{ body: out.comment, author: { login: ME }, authorAssociation: 'MEMBER' }], account).length > 0, true);
  assert.equal(failedBoardings('', asked([{ body: `Notes\n${out.comment}`, author: { login: ME }, authorAssociation: 'CONTRIBUTOR' }]), account).length > 0, false);
});

// #1030 row 146 (INT-TK1030-4, the owner, 21 Dec 2026): a reviewed pull request that joined an open train
// restarted its CI, so the owner's merge card kept moving back (train PR 2252 took three joins). A train whose
// required checks are green at its head takes no joiners: find sends the ready pull request to the next train
// and says why. One whose checks still run takes it, as before. Red on the parent: find joined the green train.
test('row 146: find joins no train whose required checks are green at its head; a running one still takes joiners', t => {
  const f = fixture(t);
  const one = f.branch('pr-1', { 'b.txt': 'b\n' });
  const first = built(f, [f.member(1, one)]);
  assert.equal(first.result.ok, true, JSON.stringify(first.result));
  const head = first.result.head;
  const withTrainChecks = runs => {
    const file = liveWithTrain(f, head, [2]);
    const value = { ...JSON.parse(fs.readFileSync(file, 'utf8')), merge_states: { 50: 'clean' } };
    const at = checkFacts.live(head, runs);
    for (const key of ['checks', 'workflow_runs', 'statuses']) value[key] = { ...value[key], ...at[key] };
    fs.writeFileSync(file, JSON.stringify(value));
    return file;
  };
  // Main's required checks are running, so only the train's own checks decide.
  const running = find(f, withTrainChecks(checkFacts.RUNNING));
  assert.equal(running.manifest.join.pr, 50, JSON.stringify(running.result));
  const green = find(f, withTrainChecks(checkFacts.GREEN));
  assert.equal(green.manifest.join, undefined, JSON.stringify(green.result));
  assert.deepEqual(green.manifest.onto, { pr: 50, branch: 'toolkit-train/one', head });
  assert.equal(green.result.next[0], `train #50's required checks are green at its head ${head.slice(0, 12)} and it is next to merge, so it takes no more joiners (each join would restart its CI): this starts the next train behind it`);
});

// PR 2272 G2 L2: find read the last train's own checks whenever a pull request was ready, even for a front train
// with main's checks done, which takes no joiners whatever its checks say, so a failed read there threw where
// main answered. It reads them only where they can change the route: a train waiting behind another, or one
// at the front while main's checks run. Red on e41af51: find threw at the hidden workflow runs.
test('row 146 L2: a front train with main\'s checks done takes no joiners, and find reads none of its checks', t => {
  const f = fixture(t);
  const one = f.branch('pr-1', { 'b.txt': 'b\n' });
  const first = built(f, [f.member(1, one)]);
  const head = first.result.head;
  const file = liveWithTrain(f, head, [2]);
  const value = JSON.parse(fs.readFileSync(file, 'utf8'));
  // Main's required checks are done; the train's head answers with its workflow runs hidden, which throws if read.
  Object.assign(value, checkFacts.live(null, checkFacts.GREEN));
  const at = checkFacts.live(head, checkFacts.GREEN);
  at.workflow_runs[head] = [];
  for (const key of ['checks', 'workflow_runs', 'statuses']) value[key] = { ...value[key], ...at[key] };
  fs.writeFileSync(file, JSON.stringify(value));
  const found = find(f, file);
  assert.equal(found.result.written, true, JSON.stringify(found.result));
  assert.deepEqual(found.manifest.onto, { pr: 50, branch: 'toolkit-train/one', head });
  assert.equal(found.result.next[0], 'train #50 closed to joiners (main\'s required checks are done) and lands next: this starts the next train behind it');
});
