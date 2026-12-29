'use strict';

// The builds whose work is only on this computer (#1546; repo/scripts/toolkit-unsaved-work.cjs UnsavedBuilds): every place
// that prints one names the same ones, and one with nothing left to find is named nowhere. Which builds the turn end names,
// and when, is in toolkit-owed-check-unsaved.test.cjs. Each test runs the real turn-end owed check
// (support/unsaved-builds-scene.cjs).

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const cache = require('../../skills/github-program-reconciler/scripts/programme-attention-cache.cjs');
const { CHILD, HOUR, NOW } = require('./support/owed-check-fixture.cjs');
const { MINUTE, refOf } = require('./support/unsaved-build.cjs');
const { LOOSE, REPOSITORY, breakMemory, commitAt, gitIn, lostBuild, moveTree, onLostDrive, onOrigin, remove } = require('./support/unsaved-builds-scene.cjs');

// Rule: no build whose work can still be found on this computer leaves the list, or is ended, without its commit being named.
// Each scene is asked in every place that prints a build: the turn end where the programme says who is at work (not this
// build), the list where it does not say, the draft of the controller's notes, and `gone`.
const everywhere = (scene, minutes) => {
  const { fx, named, gone } = scene;
  const { UnsavedBuilds } = require('../scripts/toolkit-unsaved-work.cjs');
  const builds = () => new UnsavedBuilds({ repository: REPOSITORY, root: fx.work, records: cache.readGateSessions(REPOSITORY, fx.deps), working: null, elsewhere: () => false, deps: fx.deps });
  const texts = rows => rows.map(({ text }) => text).join('\n');
  fx.lanes = { in_use: 1, picks: [], chores: { items: [], count: 0 }, held: null, builds: null, blocked: null, working: [{ issue: 5, session: cache.gateSessionHash(CHILD(5)), queue: null, frees: null }] };
  fx.net([]);
  const atWork = named(minutes);
  fx.deps.nowMs = NOW + (minutes + 31) * MINUTE;
  const { items, unread } = builds().list(() => 20000);
  const notes = texts(builds().each(() => 20000));
  return { atWork, notSaid: texts([...items, ...unread]), notes, gone: gone() };
};
const moreWork = tree => commitAt(tree, 5, 'After the last look');
const BRANCH_HERE = /on branch feat\/work-3/;
// The build's first commit is on `origin` and its last finished look found nothing unsaved (`seen: false`: no look finished; `days`: asked so much later). Then
// `change`, and the record is closed (`open`: is not). `right`: what every place says of it, with `gone` where that one differs
// (null: it ends).
const KEPT = [
  ['committed on its branch, the folder deleted', {}, ({ tree }) => { moreWork(tree); remove(tree); }, BRANCH_HERE],
  ['committed on its branch, the folder deleted, its record open', { open: true }, ({ tree }) => { moreWork(tree); remove(tree); }, BRANCH_HERE, /its chat can still save the work/],
  ['committed on its branch, the worktree removed with git', {}, ({ fx, tree }) => { moreWork(tree); gitIn(fx.work, 'worktree', 'remove', tree); }, BRANCH_HERE],
  ['committed, its branch renamed, the folder deleted', {}, ({ tree }) => { moreWork(tree); gitIn(tree, 'branch', '-m', 'feat/renamed'); remove(tree); }, /on branch feat\/renamed/],
  ['committed on no branch, its branch deleted, the folder deleted', {}, ({ tree }) => { gitIn(tree, 'switch', '--quiet', '--detach'); moreWork(tree); gitIn(tree, 'branch', '--quiet', '-D', 'feat/work-3'); remove(tree); }, LOOSE],
  ['committed, the folder moved with git', {}, scene => { commitAt(scene.tree, 170, 'More'); moveTree(scene); }, /1 commit only on this computer/, /its folder is there and can be read/],
  ['committed, the folder there but git cannot read it', {}, ({ git, tree }) => { moreWork(tree); git.fail = folder => path.resolve(folder) === path.resolve(tree); }, /not read .*git could not read it/, /could not be read just now/],
  ['no look finished, the folder there with a commit', { seen: false }, ({ tree }) => { commitAt(tree, 170, 'More'); }, /1 commit only on this computer/, /its folder is there and can be read/],
  ['no look finished, its record dropped after 30 days', { seen: false, days: 31 }, ({ tree }) => { commitAt(tree, 170, 'More'); }, /no record of it is kept any more.*1 commit only on this computer/, /its folder is there and can be read/],
  ['no look finished, committed on its branch, the folder deleted', { seen: false }, ({ tree }) => { moreWork(tree); remove(tree); }, BRANCH_HERE],
  ['the memory damaged, the worktree removed with git', {}, scene => { gitIn(scene.fx.work, 'worktree', 'remove', scene.tree); breakMemory(scene); }, /its folder is gone/, null],
  ['the memory damaged, committed on no branch, the folder deleted', {}, scene => { gitIn(scene.tree, 'switch', '--quiet', '--detach'); moreWork(scene.tree); remove(scene.tree); breakMemory(scene); }, LOOSE],
  ['this repository could not be read after the folder was deleted', {}, ({ fx, git, tree }) => { moreWork(tree); remove(tree); git.fail = folder => path.resolve(folder) === path.resolve(fx.work); }, /its folder is gone/, /this repository was not read for its commits/],
];
for (const [name, { seen = true, open = false, days = 0 }, change, right, end = right] of KEPT) {
  test(`red-first (PR 2425 G2): the build is named everywhere: ${name}`, t => {
    const scene = lostBuild(t);
    const { fx, git } = scene;
    const tree = scene.worktree();
    onOrigin(fx, refOf(tree));
    git.fail = () => !seen;
    scene.named(-20);
    git.fail = () => false;
    change({ ...scene, tree });
    if (!open) scene.close();
    // The next record written drops the ones closed over 30 days before it.
    if (days) scene.record(7, 'g2-7-a1', { closed: true, at: NOW + days * 24 * HOUR });
    const { gone: [code, said], ...lists } = everywhere(scene, days * 24 * 60 + 130);
    for (const [where, list] of Object.entries(lists)) { assert.match(list, /g1-3-a1 on #3/, where); assert.match(list, right, where); }
    assert.equal(code, end ? 1 : 0, said);
    if (end) assert.match(said, end);
  });
}
test('red-first (PR 2425 G2): a closed build on a drive that is not there is named though its last look was clean, and ends by the word for it', t => {
  const scene = onLostDrive(t, ({ build }) => { const folder = build(3, { hours: 3 }); folder.push(); return folder.work; });
  const { gone: [code, said], ...lists } = everywhere(scene, 130);
  for (const [where, list] of Object.entries(lists)) assert.match(list, /g1-3-a1 on #3.*cannot be reached now/, where);
  assert.equal(code, 1);
  assert.match(said, /cannot be reached now, so its work may still be there/);
  scene.ends(48 * 60, '--drive-lost');
});

for (const [name, later] of [['with a later commit on no branch: named everywhere', true], ['all on origin: named nowhere', false]]) {
  test(`${later ? 'red-first ' : ''}(PR 2425 G2): a closed build whose worktree of this repository is on a drive that is not there, ${name}`, t => {
    let tree;
    const scene = onLostDrive(t, ({ fx, worktree }) => { tree = worktree(); onOrigin(fx, refOf(tree)); return tree; });
    if (later) { gitIn(tree, 'switch', '--quiet', '--detach'); moreWork(tree); }
    const { gone: [code, said], ...lists } = everywhere(scene, 130);
    for (const [where, list] of Object.entries(lists)) { if (later) assert.match(list, LOOSE, where); else assert.doesNotMatch(list, /on #3/, where); }
    assert.equal(code, 1, said);
  });
}

// A commit let go as written anew is said with the one taken for its later form, wherever the build is named and when it ends.
const LET_GO = [
  ['amended, seen before', false, ({ tree }) => commitAt(tree, 90, 'Anew', { amend: true })],
  ['amended on no branch after a clean look', true, ({ fx, tree }) => {
    gitIn(tree, 'switch', '--quiet', '--detach');
    const old = commitAt(tree, 5, 'More');
    const copy = commitAt(tree, 4, 'More, reworded', { amend: true });
    gitIn(fx.work, 'update-ref', 'refs/heads/feat/work-3', copy);
    gitIn(tree, 'reset', '--quiet', '--hard', old);
    return copy;
  }],
];
for (const [name, clean, change] of LET_GO) {
  test(`red-first (PR 2425 G2 L2): a commit that is let go is named with its later form: ${name}`, t => {
    const scene = lostBuild(t);
    const { fx } = scene;
    const tree = scene.worktree();
    const first = refOf(tree);
    if (clean) onOrigin(fx, first);
    scene.named(-20);
    const copy = change({ ...scene, tree });
    const old = clean ? refOf(tree) : first;
    onOrigin(fx, copy);
    scene.close();
    remove(tree);
    const words = new RegExp(`commit ${old.slice(0, 12)} is here on no branch and is taken for the older form of ${copy.slice(0, 12)}`);
    const { gone: [code, ended], ...lists } = everywhere(scene, 130);
    for (const [where, list] of Object.entries(lists)) { assert.match(list, words, where); assert.doesNotMatch(list, /in the repository's other folders/, where); }
    assert.equal(code, 0, ended);
    assert.match(ended, words);
    assert.doesNotMatch(scene.named(24 * 60), /on #3/);
  });
}

// And what is right stays right: a build with nothing left to find is named nowhere, and is asked about once.
const LEFT = [
  ['red-first (#1546 row 281): cleaned up with all on origin, its empty folder still there', {}, ({ fx, tree }) => { gitIn(fx.work, 'worktree', 'remove', tree); fs.mkdirSync(tree); }],
  ['all on origin, the folder there', {}, () => {}],
  ['all on origin, the worktree removed with git', {}, ({ fx, tree }) => { gitIn(fx.work, 'worktree', 'remove', tree); }],
  ['its later commit on origin too, the folder deleted', {}, ({ fx, tree }) => { onOrigin(fx, moreWork(tree)); remove(tree); }],
  ['merged, its branch deleted here and on origin, the folder deleted', {}, ({ fx, tree }) => { onOrigin(fx, moreWork(tree), 'main'); gitIn(tree, 'switch', '--quiet', '--detach'); gitIn(fx.work, 'branch', '--quiet', '-D', 'feat/work-3'); gitIn(fx.work, 'update-ref', '-d', 'refs/remotes/origin/feat/work-3'); remove(tree); }],
  ['no look finished, all on origin, the folder deleted', { seen: false }, ({ tree }) => remove(tree)],
  ['the memory damaged, all on origin, the folder there', {}, scene => breakMemory(scene)],
];
for (const [name, { seen = true }, change] of LEFT) {
  test(`PR 2425 G2: the build is named nowhere and read once: ${name}`, t => {
    const scene = lostBuild(t);
    const { fx, git } = scene;
    const tree = scene.worktree();
    onOrigin(fx, refOf(tree));
    git.fail = () => !seen;
    scene.named(-20);
    git.fail = () => false;
    change({ ...scene, tree });
    scene.close();
    const { gone: [code, said], ...lists } = everywhere(scene, 130);
    for (const [where, list] of Object.entries(lists)) assert.doesNotMatch(list, /on #3/, where);
    assert.deepEqual([code, said.split(':')[0]], [1, 'Nothing ended']);
    git.reads.length = 0;
    assert.doesNotMatch(scene.named(24 * 60), /on #3/);
    assert.deepEqual(git.reads, []);
  });
}
