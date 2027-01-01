'use strict';

// How a build whose work is only on this computer leaves the controller's list once its folder is lost (#1546;
// repo/scripts/toolkit-unsaved-work.cjs UnsavedBuilds, and `toolkit-owed-check-hook.cjs gone`): the refusals, and what still
// ends it. Which builds the list names is in toolkit-owed-check-unsaved.test.cjs.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const checkpoint = require('../../skills/github-program-reconciler/scripts/programme-checkpoint.cjs');
const cache = require('../../skills/github-program-reconciler/scripts/programme-attention-cache.cjs');
const { HOUR, NOW, iso } = require('./support/owed-check-fixture.cjs');
const { MINUTE, refOf } = require('./support/unsaved-build.cjs');
const { HINT, LOOSE, REPOSITORY, breakMemory, commitAt, commitWork, freeDrive, gitAt, gitIn, lostBuild, moveTree, onLostDrive, onOrigin, remove } = require('./support/unsaved-builds-scene.cjs');

// Rule: `gone` ends a build only where a look just then says nothing this computer can reach holds its work, and its line is
// printed only there; whatever was not read, or is still here, keeps the build named, and so does its folder coming back.
// Each: a build with unsaved work, then what became of its folder after its record was closed.
const REFUSED = [
  ['the computer was too busy to read a folder that is there', ({ build, git }) => { build(3, { hours: 3 }); return () => { git.takes = 3000; }; }, /could not be read just now \(this computer ran out of time for it\)/],
  ['a crash cut the index file of the folder short', ({ build }) => { const { work } = build(3, { hours: 3 }); return () => fs.writeFileSync(path.join(work, '.git', 'index'), 'x'); }, /could not be read just now \(git could not read it\)/],
  ['a worktree lost its git data in the repository, its files still there', ({ fx, worktree }) => { worktree(); return () => remove(path.join(fx.work, '.git', 'worktrees', 'tree-3')); }, /could not be read just now/],
  ['the folder lost its .git, its files still there', ({ build }) => { const { work } = build(3, { hours: 3 }); return () => { fs.writeFileSync(path.join(work, 'x.txt'), 'x'); remove(path.join(work, '.git')); }; }, /no git checkout any more, but files may still be in it: take out/],
  ['a worktree is gone, its branch is here', ({ worktree }) => { const tree = worktree(); return () => remove(tree); }, /still in this repository on branch feat\/work-3: run the personal-data check on it/],
  ['a worktree is gone, its commit is here on no branch', ({ worktree }) => { const tree = worktree(null); return () => remove(tree); }, /commit [0-9a-f]{12} is still in this repository on no branch of its own: put it on one \(`git branch <name> [0-9a-f]{12}`\)/],
  ['a worktree is gone, its branch here got a commit after the last look', ({ worktree, named }) => { const tree = worktree('feat/work-3', { files: true }); named(-150); return () => { gitIn(tree, 'add', '--', 'work.txt'); gitIn(tree, 'commit', '--quiet', '-m', 'Later'); remove(tree); }; }, /on branch feat\/work-3/],
  ['a worktree is gone, its branch here was written anew', ({ worktree }) => { const tree = worktree(); return () => { gitIn(tree, 'commit', '--quiet', '--amend', '-m', 'Anew'); remove(tree); }; }, /on branch feat\/work-3/],
  ['a worktree is gone, only the default branch here holds its commit', ({ fx, worktree }) => { const tree = worktree(null); const sha = refOf(tree); return () => { remove(tree); gitIn(fx.work, 'update-ref', 'refs/heads/main', sha); }; }, /on no branch of its own/],
  ['the folder is gone and there was no time to ask this repository', ({ build, git }) => { const { work } = build(3, { hours: 3 }); return () => { remove(work); git.takes = 6000; git.fail = () => true; }; }, /this repository was not read for its commits \(this computer ran out of time for it\): run this again/, true],
  ['the folder is gone and this repository could not be read', ({ fx, build, git }) => { const { work } = build(3, { hours: 3 }); return () => { remove(work); git.fail = folder => path.resolve(folder) === path.resolve(fx.work); }; }, /this repository was not read for its commits \(git could not read it\)/, true],
  ['the system does not let the folder be seen', ({ build }, t) => { const { work } = build(3, { hours: 3 }); return () => {
    const real = { statSync: fs.statSync, existsSync: fs.existsSync };
    t.after(() => Object.assign(fs, real));
    fs.statSync = (place, options) => { if (String(place).startsWith(work)) throw Object.assign(new Error('no'), { code: 'EACCES' }); return real.statSync(place, options); };
    fs.existsSync = place => !String(place).startsWith(work) && real.existsSync(place);
  }; }, /cannot be reached now/],
  ['the folder is behind a link that leads nowhere now', ({ fx, build, bind }) => { const { dir, work } = build(3, { hours: 3 }); const link = path.join(fx.dir, 'link'); fs.symlinkSync(dir, link, 'junction'); bind(3, 'g1-3-a1', path.join(link, path.basename(work))); return () => { fs.unlinkSync(link); fs.symlinkSync(path.join(fx.dir, 'nowhere'), link, 'junction'); }; }, /cannot be reached now/],
  ...(process.platform === 'win32' ? [['the drive the folder is on is not there', ({ build, bind }) => { build(3, { hours: 3 }); return () => bind(3, 'g1-3-a1', freeDrive()); }, /cannot be reached now/]] : []),
];
for (const [name, set, why, hint] of REFUSED) {
  test(`red-first (PR 2410 G2 M4): gone is refused, and the build stays named: ${name}`, t => {
    const scene = lostBuild(t);
    const then = set(scene, t);
    assert.match(scene.named(), /g1-3-a1 on #3: 1 (?:commit|changed file) only/);
    scene.close();
    then();
    scene.refused(why, hint);
  });
}

// A look at a folder that is gone starts git six times. Beside a full load on 31 December 2026 each took 1.5 to 2.8 seconds, so one
// look took 11 of the 5 it has. The hook says so then, and the hook pack's rows for such a build take that answer too.
test('red-first (#1808 row 451, #1807 row 213): the pack rows of a build whose folder is gone take the hook\'s own words that time ran out, and no other answer without theirs', t => {
  const pack = require('../scripts/toolkit-hook-pack.cjs');
  const rows = pack.loadCorpus().rows.filter(row => /^UNSAVED\.controller-told-of-a-commit-(?:on-no-branch|let-go-as-rewritten)$/.test(row.id));
  assert.equal(rows.length, 2);
  const answer = context => ({ decision: 'deny', reason: 'toolkit-owed-check-hook', context, problems: [], failed: [], late: [] });
  const { build, git, close, end, newChat } = lostBuild(t);
  const says = minutes => { newChat(); return end(minutes).result.output.reason; };
  const { work } = build(3, { hours: 3 });
  says(0); close(); remove(work);
  git.takes = 6000; git.fail = () => true;
  const late = says(31);
  git.takes = 0;
  const failed = says(62);
  for (const row of rows) {
    assert.equal(pack.meets(row, 'claude', answer(late)), true, `${row.id}: ${late}`);
    assert.equal(pack.meets(row, 'claude', answer(failed)), false, `${row.id}: git could not read it, for another reason`);
    assert.equal(pack.meets(row, 'claude', answer(late.replaceAll('this repository was not read for it just now', 'x'))), false, `${row.id}: something else ran out of time`);
  }
});

test('red-first (PR 2410 G2 M4): a build ended by gone is named again when its folder is back', t => {
  const { build, named, close, ends, refused } = lostBuild(t);
  const { work } = build(3, { hours: 3 });
  named();
  close();
  fs.renameSync(work, `${work}-away`);
  assert.match(named(31), HINT);
  ends(12 * 60);
  fs.renameSync(`${work}-away`, work);
  refused(/its folder is there and can be read/);
});

test('red-first (PR 2410 G2 M4): a build that is truly gone still leaves the list', async t => {
  await t.test('an empty leftover of its folder', t2 => {
    const { build, named, close, ends } = lostBuild(t2);
    const { work } = build(3, { hours: 3 });
    named();
    close();
    for (const name of fs.readdirSync(work)) remove(path.join(work, name));
    ends();
  });
  await t.test('its branch here is on origin, written anew after the last look', t2 => {
    const { fx, worktree, named, close, ends } = lostBuild(t2);
    const tree = worktree();
    named();
    close();
    gitIn(tree, 'commit', '--quiet', '--amend', '-m', 'Anew');
    gitIn(fx.work, 'update-ref', 'refs/remotes/origin/feat/work-3', refOf(tree));
    remove(tree);
    assert.match(named(31), HINT);
    ends();
  });
  await t.test('a memory that cannot be read', t2 => {
    const { fx, build, named, close, ends } = lostBuild(t2);
    const { work } = build(3, { hours: 3 });
    named();
    close();
    remove(work);
    fs.writeFileSync(path.join(checkpoint.sessionsDir({ home: fx.home }), `${checkpoint.sessionHash('00000000-0000-4000-a000-000000000003')}.unsaved.json`), '{');
    assert.match(ends(), /what it held is not known/);
  });
  await t.test('one of two folders, the other still named', t2 => {
    const { fx, build, record, named, gone } = lostBuild(t2);
    const [first, second] = [build(3, { hours: 3 }), build(4, { hours: 3 })];
    checkpoint.writeLocalBinding({ session_hash: checkpoint.sessionHash('00000000-0000-4000-a000-000000000004'), repository: REPOSITORY, issue: 3, assignment: 'g1-3-a1', role: 'G1', repo_root: second.work, bound_at: iso(NOW - 5 * HOUR) }, { home: fx.home });
    named();
    for (const n of [3, 4]) record(n, `g1-${n}-a1`, { closed: true, at: NOW });
    remove(first.work);
    const [code, out] = gone();
    assert.equal(code, 0, out);
    assert.match(out, /^Named no more: g1-3-a1 on #3 .* Still named: g1-3-a1 on #3 .*its folder is there and can be read/);
    assert.match(named(48 * 60), /g1-3-a1 on #3/);
  });
});

test('red-first (PR 2410 G2 M4): the commits of a gone worktree leave the list once origin shows them and what its branch here got since', t => {
  const { fx, worktree, named, close, gone } = lostBuild(t);
  const tree = worktree();
  named();
  close();
  const first = refOf(tree);
  gitIn(tree, 'commit', '--quiet', '--allow-empty', '-m', 'Later');
  const later = refOf(tree);
  remove(tree);
  gitIn(fx.work, 'update-ref', 'refs/remotes/origin/feat/work-3', first);
  assert.match(named(125), /on branch feat\/work-3/);
  gitIn(fx.work, 'update-ref', 'refs/remotes/origin/feat/work-3', later);
  assert.match(gone().join(), /^1,Nothing ended: .*its work was found on GitHub, so it leaves the list by itself/);
  assert.doesNotMatch(named(24 * 60), /on #3/);
});

test('red-first (PR 2410 G2 M4): the draft of the notes names the branch that still holds a gone build', t => {
  const { fx, worktree, named, close } = lostBuild(t);
  const tree = worktree();
  named();
  close();
  remove(tree);
  const { UnsavedBuilds } = require('../scripts/toolkit-unsaved-work.cjs');
  const [{ text, safe }] = new UnsavedBuilds({ repository: REPOSITORY, root: fx.work, records: cache.readGateSessions(REPOSITORY, fx.deps), working: null, elsewhere: () => false, deps: fx.deps }).each(() => 8000);
  assert.equal(safe, false);
  assert.match(text, /its folder is gone, but its work is still in this repository on branch feat\/work-3/);
  assert.deepEqual(require('../scripts/toolkit-controller-notes-file.cjs').ControllerNotes.faults(`- ${text}`), []);
});

// ---- rows 275 and 276 (#1546): each input, and what is right; red on the code before them unless it says "stays" ----

// Each starts in a worktree on feat/work-3 with one commit that a look has seen, and leaves that branch on `origin`.
const REWRITTEN = [
  ['a commit made on no branch after the branch\'s own', LOOSE, ({ fx, tree, named, first }) => { gitIn(tree, 'switch', '--quiet', '--detach'); commitAt(tree, 170, 'Detached'); named(31); onOrigin(fx, first); }],
  ['the branch moved back to what origin has', LOOSE, ({ fx, tree }) => { gitIn(tree, 'reset', '--quiet', '--hard', 'refs/remotes/origin/main'); }],
  ['a second branch, deleted here', LOOSE, ({ fx, tree, named, first }) => { gitIn(tree, 'switch', '--quiet', '-c', 'feat/second'); commitAt(tree, 170, 'Second'); named(31); gitIn(tree, 'switch', '--quiet', '--detach', first); gitIn(tree, 'branch', '--quiet', '-D', 'feat/second'); onOrigin(fx, first); }],
  ['made anew on no branch, the branch holds only the older form', LOOSE, ({ fx, tree, named, first }) => { gitIn(tree, 'switch', '--quiet', '--detach'); commitAt(tree, 100, 'Better', { amend: true }); named(31); onOrigin(fx, first); }],
  ['two commits of one second, the branch holds a copy of one', LOOSE, ({ fx, tree, named }) => { gitIn(tree, 'reset', '--quiet', '--hard', 'refs/remotes/origin/main'); commitAt(tree, 170, 'One'); commitAt(tree, 170, 'Two'); named(31); gitIn(tree, 'reset', '--quiet', '--hard', 'HEAD~1'); onOrigin(fx, commitAt(tree, 90, 'One anew', { amend: true })); }],
  ['another author\'s commit of the same second on the branch', LOOSE, ({ fx, tree }) => { gitIn(tree, 'reset', '--quiet', '--hard', 'refs/remotes/origin/main'); onOrigin(fx, commitAt(tree, 180, 'Theirs', { author: 'other@example.com' })); }],
  ['git gives no answer when asked for the copies', /this repository was not read for its commits \(git could not read it\)/, ({ fx, tree, git }) => { onOrigin(fx, commitAt(tree, 90, 'Anew', { amend: true })); const { runGit } = fx.deps; fx.deps.runGit = (args, options) => (args.some(arg => arg.startsWith('--format=%ct')) ? { status: 128, stdout: Buffer.alloc(0) } : runGit(args, options)); }],
  ['stays: amended', null, ({ fx, tree }) => { onOrigin(fx, commitAt(tree, 90, 'Anew, other words and files', { amend: true })); }],
  ['stays: rebased, two commits', null, ({ fx, tree, named }) => {
    commitAt(tree, 170, 'Two');
    named(31);
    gitIn(fx.work, 'commit', '--quiet', '--allow-empty', '-m', 'Main went on');
    onOrigin(fx, refOf(fx.work), 'main');
    gitAt(tree, 90, ['rebase', '--quiet', 'refs/remotes/origin/main']);
    onOrigin(fx, refOf(tree));
  }],
];
for (const [name, right, change] of REWRITTEN) {
  test(`red-first (#1546 row 275): a commit here on no branch: ${name}`, t => {
    const scene = lostBuild(t);
    const tree = scene.worktree('feat/work-3', { files: true });
    const first = commitAt(tree, 180, 'Work');
    scene.named();
    change({ ...scene, tree, first });
    scene.close();
    remove(tree);
    if (right) scene.refused(right, !LOOSE.source.includes(right.source)); else scene.ends();
  });
}
test('red-first (#1546 row 275): a commit here on no branch is named beside the branch that is not pushed', t => {
  const scene = lostBuild(t);
  const tree = scene.worktree();
  scene.named(-20);
  gitIn(tree, 'switch', '--quiet', '--detach');
  commitAt(tree, 170, 'Detached');
  scene.named(20);
  scene.close();
  remove(tree);
  const list = scene.named(60);
  assert.match(list, LOOSE);
  assert.match(list, /on branch feat\/work-3/);
});

// Each: a worktree a look has seen (on `branch`, with a commit or only a changed file), then what came after that look.
const AFTER = [
  ['committed on a new branch, the folder gone', { files: true }, ({ tree }) => { gitIn(tree, 'switch', '--quiet', '-c', 'feat/new-name'); commitWork(tree); remove(tree); }, /on branch feat\/new-name/],
  ['committed on no branch, the folder gone', { branch: null, files: true }, ({ tree }) => { commitWork(tree); remove(tree); }, LOOSE],
  ['the memory damaged, the folder gone, its branch here', {}, scene => { remove(scene.tree); breakMemory(scene); }, /on branch feat\/work-3/],
  ['moved with git, a changed file in it', { files: true }, moveTree, /its folder is there and can be read/],
  ['moved with git, on no branch', { branch: null, files: true }, moveTree, /its folder is there and can be read/],
  ['stays: moved with git, then gone from there', {}, scene => { moveTree(scene); remove(`${scene.tree}-moved`); }, /on branch feat\/work-3/],
];
for (const [name, { branch = 'feat/work-3', files = false }, change, why] of AFTER) {
  test(`red-first (#1546 row 276 L9): what the last look never saw is asked for: ${name}`, t => {
    const scene = lostBuild(t);
    const tree = scene.worktree(branch, { files });
    scene.named(180);
    scene.close();
    change({ ...scene, tree });
    scene.refused(why);
  });
}
for (const [name, close] of [['its record open, over by the programme', () => {}], ['its record closed', scene => scene.close()]]) {
  test(`red-first (#1546 row 276 L9): committed on its branch after a clean look, then the folder gone: ${name}`, t => {
    const scene = lostBuild(t);
    const { fx } = scene;
    const tree = scene.worktree();
    onOrigin(fx, refOf(tree));
    assert.doesNotMatch(scene.named(), /on #3/);
    commitAt(tree, -5, 'After it');
    remove(tree);
    // The first pass finds it while the record is open; a close after that must not take it off.
    const list = minutes => { const { UnsavedBuilds } = require('../scripts/toolkit-unsaved-work.cjs'); const { items, unread } = new UnsavedBuilds({ repository: REPOSITORY, root: fx.work, records: cache.readGateSessions(REPOSITORY, fx.deps), working: { sessions: [], at: iso(NOW + minutes * MINUTE) }, elsewhere: () => false, deps: { ...fx.deps, nowMs: NOW + minutes * MINUTE } }).list(() => 20000); return [...items, ...unread].map(({ text }) => text).join(); };
    assert.match(list(31), /on branch feat\/work-3/);
    close(scene);
    assert.match(list(62), /on branch feat\/work-3/);
    onOrigin(fx, refOf(fx.work, 'refs/heads/feat/work-3'));
    assert.equal(list(93), '');
  });
}
test('red-first (#1546 row 276 L9): a damaged memory and a look that failed after it keep the build named', t => {
  const scene = lostBuild(t);
  scene.build(3, { hours: 3 });
  scene.named();
  scene.close();
  breakMemory(scene);
  scene.git.fail = () => true;
  for (const minutes of [31, 62, 24 * 60]) assert.match(scene.named(minutes), /g1-3-a1 on #3/);
});
test('red-first (#1546 row 276 L9): work committed between a clean last look and the close is found, and a clean build is read once', t => {
  const scene = lostBuild(t);
  const { work, push, commit } = scene.build(3, { hours: 4 });
  push();
  assert.doesNotMatch(scene.named(-60), /on #3/);
  commit(180, 'later.txt');
  scene.close();
  assert.match(scene.named(), /g1-3-a1 on #3 .*: 1 commit only on this computer/);
  push();
  scene.named(31);
  scene.git.reads.length = 0;
  scene.named(62);
  assert.deepEqual(scene.git.reads, [], work);
});
test('a name git gave to another worktree since is not followed as a move', t => {
  const scene = lostBuild(t);
  const { fx } = scene;
  const tree = scene.worktree('feat/work-3', { files: true });
  scene.named(180);
  scene.close();
  gitIn(fx.work, 'worktree', 'remove', '--force', tree);
  fs.mkdirSync(path.join(fx.dir, 'other'));
  gitIn(fx.work, 'worktree', 'add', '--quiet', '--detach', path.join(fx.dir, 'other', 'tree-3'), 'refs/remotes/origin/main');
  assert.match(scene.named(24 * 60), /g1-3-a1 on #3 .*1 changed file only on this computer.*its folder is gone/);
});

test('red-first (#1546 row 276 L10): a build on a drive that is not there names its branch here, and ends once origin holds its commits', t => {
  const { fx, named, gone } = onLostDrive(t, scene => scene.worktree());
  assert.match(named(31), /cannot be reached now, but its work is still in this repository on branch feat\/work-3/);
  assert.match(gone('--drive-lost').join(), /^1,Nothing ended: .*on branch feat\/work-3/);
  onOrigin(fx, refOf(fx.work, 'refs/heads/feat/work-3'));
  assert.doesNotMatch(named(24 * 60), /on #3/);
});
test('red-first (#1546 row 276 L10): a drive gone for good ends by its own word, and the build is named again when it is back', t => {
  const { named, gone, ends, back } = onLostDrive(t, scene => scene.build(3, { hours: 3 }).work);
  assert.match(named(31), /Where that drive or link is gone for good, `[^`]*gone g1-3-a1 --drive-lost`/);
  assert.match(gone().join(), /^1,Nothing ended: .*cannot be reached now, so its work may still be there/);
  assert.match(gone('--drive').join(), /^1,Nothing ended: give one assignment id/);
  assert.match(named(24 * 60), /on #3/);
  ends(48 * 60, '--drive-lost');
  back();
  assert.match(named(72 * 60), /g1-3-a1 on #3/);
});
test('red-first (#1546 row 276 L9): a folder moved to a drive that is not there now is not taken as gone', t => {
  const scene = lostBuild(t);
  const tree = scene.worktree('feat/work-3', { files: true });
  scene.named(180);
  scene.close();
  const link = path.join(scene.fx.dir, 'drive');
  fs.symlinkSync(path.join(scene.fx.dir, 'nowhere'), link, 'junction');
  fs.writeFileSync(path.join(scene.fx.work, '.git', 'worktrees', 'tree-3', 'gitdir'), `${path.join(link, 'tree-3', '.git')}\n`);
  remove(tree);
  scene.refused(/cannot be reached now/);
});
test('the word for a lost drive ends nothing where the folder is there or was not read', t => {
  const scene = lostBuild(t);
  scene.build(3, { hours: 3 });
  scene.named();
  scene.close();
  assert.match(scene.gone('--drive-lost').join(), /^1,Nothing ended: .*its folder is there and can be read/);
  scene.git.fail = () => true;
  assert.match(scene.gone('--drive-lost').join(), /^1,Nothing ended: .*could not be read just now/);
});
