'use strict';

// The controller's own list of builds whose work is only on this computer (#1546; repo/scripts/toolkit-unsaved-work.cjs
// UnsavedBuilds): which builds it names, and that every place names the same ones. How a build whose folder is lost ends is
// in toolkit-owed-check-unsaved-gone.test.cjs. Each test runs the real turn-end owed check (support/unsaved-builds-scene.cjs).

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const { defaultRunGit } = require('../scripts/toolkit-governance-binding.cjs');
const { goneMain } = require('../scripts/toolkit-owed-check-hook.cjs');
const checkpoint = require('../../skills/github-program-reconciler/scripts/programme-checkpoint.cjs');
const cache = require('../../skills/github-program-reconciler/scripts/programme-attention-cache.cjs');
const { CHILD, HOUR, NOW, SESSION } = require('./support/owed-check-fixture.cjs');
const { MINUTE, refOf } = require('./support/unsaved-build.cjs');
const { LOOSE, REPOSITORY, breakMemory, commitAt, controller, gitIn, lostBuild, moveTree, onLostDrive, onOrigin, remove } = require('./support/unsaved-builds-scene.cjs');

test('a build unsaved for three hours is listed, one for an hour is not, and the unreadable and the missing folder are named', t => {
  const { build, end, git } = controller(t);
  build(1, { hours: 1 });
  build(3, { hours: 3 });
  const unreadable = build(4, { hours: 3 }).work;
  fs.rmSync(build(5, { hours: 3 }).work, { recursive: true, force: true, maxRetries: 5 });
  git.fail = folder => folder === unreadable;
  const { list, unread } = end();
  assert.match(list, /^Builds whose work is only on this computer \(1\):/);
  assert.match(list, /g1-3-a1 on #3: 1 commit only on this computer, the oldest for about 3 h/);
  assert.match(list, /Message each build's chat now to save its branch to GitHub/);
  assert.match(unread, /g1-4-a1 on #4: whether its work is on GitHub was not read \(git could not read it\)/);
  assert.match(unread, /g1-5-a1 on #5: whether its work is on GitHub was not read \(its folder is gone\)/);
  assert.doesNotMatch(`${list}${unread}`, /g1-1-a1/);
});

test('the folders are read once in 30 minutes, the one unread for the longest first, within one limit', t => {
  const { build, end, git } = controller(t);
  const names = [1, 2, 3].map(n => path.basename(build(n, { hours: 3 }).dir));
  // Each git call takes 2 seconds, so the 8 seconds of one pass read one folder and part of the next.
  git.takes = 2000;
  const first = end();
  assert.deepEqual([...new Set(first.reads)].length, 2);
  assert.match(first.unread, /this computer ran out of time for it/);
  assert.deepEqual(end(10).reads, [], 'not again within 30 minutes');
  const second = end(31);
  assert.notEqual(second.reads[0], first.reads[0], 'the folder read last time waits');
  git.takes = 0;
  const all = end(62);
  assert.deepEqual([...new Set(all.reads)].sort(), [...names].sort());
});

test('folders git is always too slow for do not keep the others from being read', t => {
  const { fx, build, end } = controller(t);
  for (const n of [1, 2, 3]) build(n, { hours: 3 });
  // The two git is asked about first are the slow ones: at the 5 seconds of one look they use up the 8 of a pass.
  const slow = new Set();
  let ran = 0;
  Object.assign(fx.deps, { runningClock: () => ran, runGit(args, options) { if (slow.size < 2) slow.add(args[1]); if (!slow.has(args[1])) return defaultRunGit(args, options); ran += 5000; return { status: null, stdout: Buffer.alloc(0) }; } });
  const lists = [0, 31].map(minutes => { ran = 0; return end(minutes).list; });
  assert.match(lists.join(''), /g1-\d-a1 on #\d: 1 commit only on this computer/);
});

test('what the builder saved since is not listed again, and work still unsaved is told again after two hours', t => {
  const { build, end, memory } = controller(t);
  build(3, { hours: 3 });
  assert.match(end().list, /g1-3-a1/);
  assert.equal(end(40).list, '', 'told less than two hours ago');
  assert.match(end(125).list, /g1-3-a1 on #3: 1 commit only on this computer, the oldest for about 5 h/);
  // The builder's own hook looked after its push, ten minutes on.
  memory(3).update(kept => ({ ...kept, seen: null, look: { at: NOW + 135 * MINUTE, commits: 0, files: 0, since: null } }));
  assert.equal(end(140).list, '');
});

test('the pass after a stop reads no folder again', t => {
  const { build, end } = controller(t);
  build(3, { hours: 3 });
  assert.deepEqual(end(0, { stop_hook_active: true }).reads, []);
});

test('only open builds of this computer count: plans, reviews, closed, replaced and cloud ones are left out, and a build that never bound is named after two hours', t => {
  const { build, bind, record, end } = controller(t);
  build(1, { hours: 3, assignment: 'g0-1-a1', role: 'G0' });
  build(2, { hours: 3, assignment: 'g2d-2-a1', role: null });
  build(3, { hours: 3, closed: true });
  record(4, 'g1-4-a1', { host: 'claude-projects' });
  record(5, 'g1-5-a1', { host: 'claude-code-cloud' });
  record(6, 'g1-6-a1', { at: NOW - HOUR });
  record(7, 'g1-7-a1');
  // The chat of build 8 went on under a second assignment.
  const folder = build(8, { hours: 3 });
  bind(8, 'g1-8-a2', folder.work);
  record(8, 'g1-8-a2', { at: NOW - HOUR });
  // A binding an older Toolkit wrote names no role; its assignment says it is a build.
  build(9, { hours: 3, role: null });
  const { list, unread } = end();
  assert.deepEqual([...list.matchAll(/g\w+-\d-a\d on #\d/g)].map(([name]) => name).sort(), ['g1-8-a2 on #8', 'g1-9-a1 on #9']);
  assert.match(unread, /g1-7-a1 on #7: whether its work is on GitHub was not read \(its chat has no folder on record on this computer\)/);
  assert.doesNotMatch(unread, /#4|#5|#6|#8/);
});

test('a build the programme says is over is named no more once its folder is gone, but work still in it is', t => {
  const { build, end } = controller(t, { working: [5] });
  fs.rmSync(build(3, { hours: 3 }).work, { recursive: true, force: true, maxRetries: 5 });
  build(4, { hours: 3 });
  fs.rmSync(build(5, { hours: 3 }).work, { recursive: true, force: true, maxRetries: 5 });
  const { list, unread } = end();
  assert.match(list, /g1-4-a1 on #4/);
  assert.match(unread, /g1-5-a1 on #5/);
  assert.doesNotMatch(`${list}${unread}`, /g1-3-a1/);
});

// Row 269 L10: a takeover closes a lost chat's record as a normal step, and the build went off the list with its work still
// only in its folder. The closes below are the ones `gate-session --closed` writes.
test('red-first (#1546 row 269 L10): a closed build stays on the list until a finished look finds its work on origin', t => {
  const { build, record, newChat, git, ...chat } = controller(t);
  const end = minutes => { newChat(); return chat.end(minutes); };
  const folder = build(3, { hours: 3 });
  const other = build(4, { hours: 3 });
  build(5, { hours: 1 });
  assert.match(end().list, /g1-3-a1 on #3: 1 commit only on this computer/);
  for (const n of [3, 4, 5]) record(n, `g1-${n}-a1`, { closed: true, at: NOW });
  // The new chat goes on in another folder, from main.
  build(6, { hours: 0, assignment: 'g1-3-a1-e7' });
  const listed = end(31).list;
  assert.match(listed, /g1-3-a1 on #3 \(its record is closed; folder work\): 1 commit only on this computer, the oldest for about 4 h/);
  assert.match(listed, /g1-4-a1 on #4 \(its record is closed/);
  assert.doesNotMatch(listed, /on #5/, 'not two hours old yet');
  // A look that fails says so and drops nothing; so does a folder that is gone.
  git.fail = at => at === folder.work;
  fs.rmSync(other.work, { recursive: true, force: true, maxRetries: 5 });
  const failed = end(65).list;
  assert.match(failed, /g1-3-a1 on #3 .*could not be read since/);
  assert.match(failed, /g1-4-a1 on #4 .*its folder is gone, so this may be lost/);
  assert.match(failed, /g1-5-a1 on #5 \(its record is closed/, 'its commit is over two hours old now');
  // Pushed, and seen there: named no more.
  git.fail = () => false;
  folder.push();
  const saved = end(100);
  assert.doesNotMatch(saved.list + saved.unread, /g1-3-a1 on #3/);
  assert.match(saved.list, /g1-4-a1 on #4/);
});

// Rule: a closed build whose folder is gone ends once `origin` holds its commits, or by the controller's own word; its line names both.
test('red-first (PR 2410 G2 L3): a closed build whose folder is gone ends once origin shows its commits here, never by a commit that is not there', t => {
  const { fx, build, record, newChat, ...chat } = controller(t);
  const end = minutes => { newChat(); return chat.end(minutes); };
  const [folder, lost] = [build(3, { hours: 3 }), build(4, { hours: 4 })];
  // The controller's own checkout, another clone of the repository.
  const here = (...args) => { const run = defaultRunGit(['-C', fx.work, ...args], { timeout: 60000 }); assert.equal(run.status, 0, `${args}: ${run.stderr}`); return run; };
  const fetch = () => here('fetch', '--quiet', folder.remote, '+refs/heads/*:refs/remotes/origin/*');
  fetch();
  end();
  for (const n of [3, 4]) record(n, `g1-${n}-a1`, { closed: true, at: NOW });
  const sha = refOf(folder.work).slice(0, 7);
  folder.push();
  for (const { work } of [folder, lost]) fs.rmSync(work, { recursive: true, force: true, maxRetries: 5 });
  const named = end(31).list;
  assert.match(named, new RegExp(`g1-3-a1 on #3 .*look for commit ${sha} or branch feat/build-9 in the repository's other folders and push it; this ends once .git fetch origin. shows it here`));
  assert.match(named, /Where it cannot be found, `node "[^"]+toolkit-owed-check-hook\.cjs" gone g1-3-a1` takes it off this list/);
  fetch();
  const after = end(62);
  assert.doesNotMatch(after.list + after.unread, /on #3/);
  assert.match(after.list, /g1-4-a1 on #4/, 'its commit is nowhere else');
  assert.doesNotMatch(end(24 * 60).list, /on #3/);
});

test('red-first (PR 2410 G2 L3): changed files lost with their folder end by the controller\'s word, which is refused while the work can still be saved', t => {
  const { fx, build, record, newChat, git, ...chat } = controller(t);
  const end = minutes => { newChat(); return chat.end(minutes); };
  const folder = build(3, { hours: 0 });
  fs.writeFileSync(path.join(folder.work, 'stray.txt'), 'x');
  fs.utimesSync(path.join(folder.work, 'stray.txt'), new Date(NOW - 3 * HOUR), new Date(NOW - 3 * HOUR));
  end(-150);
  const gone = (...args) => { let out = ''; const say = { write: text => { out += text; } }; const code = goneMain(args, { ...fx.deps, cwd: fx.work, stdout: say, stderr: say }); return [code, out]; };
  assert.match(end().list, /g1-3-a1 on #3: 1 changed file only/);
  assert.deepEqual(gone('g1-3-a1'), [1, 'Nothing ended: the record of g1-3-a1 is open, so its chat can still save the work; close the record first where that chat is gone.\n']);
  record(3, 'g1-3-a1', { closed: true, at: NOW });
  assert.match(gone('g1-3-a1').join(), /^1,Nothing ended: g1-3-a1 on #3 .*: its folder is there and can be read/);
  fs.rmSync(folder.work, { recursive: true, force: true, maxRetries: 5 });
  assert.match(end(31).list, /its folder is gone, so this may be lost; the changed files went with the folder\. Where it cannot be found, /);
  assert.match(end(26 * 60).list, /on #3/, 'still there a day later');
  assert.deepEqual(gone('g1-3-a1'), [0, 'Named no more: g1-3-a1 on #3 (its record is closed; folder work), 1 changed file not on GitHub, branch feat/build-9.\n']);
  const after = end(27 * 60);
  assert.doesNotMatch(after.list + after.unread, /on #3/);
  for (const args of [['g1-3-a1'], ['g1-9-a1']]) assert.match(gone(...args).join(), /^1,Nothing ended: no build /);
  for (const args of [[], ['a', 'b']]) assert.match(gone(...args).join(), /^1,Nothing ended: give one assignment id/);
});

test('red-first (#1546 row 269 L10): a closed build with nothing known in it is not named, and one whose memory cannot be read is looked at again', t => {
  const { build, record, end, newChat, memory } = controller(t);
  const clean = build(3, { hours: 3 });
  clean.push();
  build(4, { hours: 3 });
  build(7, { hours: 3, closed: true });
  end();
  for (const n of [3, 4]) record(n, `g1-${n}-a1`, { closed: true, at: NOW });
  assert.equal(memory(4).kept, true);
  fs.writeFileSync(path.join(memory(4).folder, fs.readdirSync(memory(4).folder).find(name => name === `${checkpoint.sessionHash('00000000-0000-4000-a000-000000000004')}.unsaved.json`)), '{broken');
  newChat();
  const { list, unread } = end(31);
  assert.match(list, /g1-4-a1 on #4 \(its record is closed/);
  assert.doesNotMatch(list + unread, /on #3|on #7/);
});

test('gate records that cannot be read are said, never taken as no builds', t => {
  const { fx, build, end } = controller(t);
  build(3, { hours: 3 });
  const folder = cache.cacheFile(REPOSITORY, { home: fx.home }).replace(/\.json$/, '.gates');
  assert.equal(fs.existsSync(folder), true);
  fs.rmSync(folder, { recursive: true, force: true });
  fs.writeFileSync(folder, 'not a folder');
  assert.match(end().unread, /the open builds on this computer could not be listed/);
});

test('a chat that is no controller reads no builder\'s folder', t => {
  const { fx, build, git } = controller(t);
  build(3, { hours: 3 });
  fx.rows = fx.rows.slice(0, 0);
  fx.shell('git status').writeTranscript();
  fx.run({ session_id: SESSION });
  assert.deepEqual(git.reads, []);
});

// ---- row 270 (#1546): each input, and what is right; red on the code before it ----

test('red-first (#1546 row 270): of folders tried in one pass, the one whose look did not finish goes first', async t => {
  // How long git takes over each folder at each of its three calls, the turn ends, and which builds a finished look read by then.
  for (const [what, takes, ends, time] of [
    ['two folders that need 4.5 seconds each', [1500, 1500], [0, 31]],
    ['the first always too slow, the second at 4.5 seconds', [2500, 1500], [0, 31, 62], { never: [1] }],
    ['three at 4.5 seconds', [1500, 1500, 1500], [0, 31, 62]],
    ['five at 4.5 seconds', [1500, 1500, 1500, 1500, 1500], [0, 31, 62, 93, 124]],
    ['only 4 seconds left at each turn end, two at 3', [1000, 1000], [0, 31], { left: 4000 }],
  ]) {
    await t.test(what, t2 => {
      const { fx, bind, record, memory } = controller(t2);
      const cost = new Map(takes.map((ms, at) => {
        const [folder, id] = [path.join(fx.dir, `folder-${at + 1}`), `g1-${at + 1}-a1`];
        fs.mkdirSync(path.join(folder, '.git'), { recursive: true });
        bind(at + 1, id, folder);
        record(at + 1, id);
        return [folder, ms];
      }));
      let ran = 0;
      Object.assign(fx.deps, { runningClock: () => ran, runGit(args, options) {
        const ms = Math.min(cost.get(args[1]) ?? 0, options.timeout);
        ran += ms;
        return { status: ms < cost.get(args[1]) ? null : 0, stdout: Buffer.from(args.includes('status') ? `# branch.oid ${'a'.repeat(40)}\0# branch.head feat/a\0` : '') };
      } });
      const { UnsavedBuilds } = require('../scripts/toolkit-unsaved-work.cjs');
      for (const minutes of ends) {
        ran = 0;
        new UnsavedBuilds({ repository: REPOSITORY, root: fx.work, records: cache.readGateSessions(REPOSITORY, fx.deps), working: null, elsewhere: () => false, deps: { ...fx.deps, nowMs: NOW + minutes * MINUTE } }).list(() => (time?.left ?? 20000) - ran);
      }
      assert.deepEqual(takes.map((_, at) => at + 1).filter(n => !memory(n).read()?.look), time?.never ?? []);
    });
  }
});

test('red-first (#1546 row 276 L11): a closed build with unsaved work stays named after its record is dropped at 30 days', t => {
  const scene = lostBuild(t);
  const DAY = 24 * 60;
  const { work, push } = scene.build(3, { hours: 3 });
  scene.build(4, { hours: 3 }).push();
  // A review's folder, whose last look found work too, is no build's.
  scene.build(5, { hours: 3, assignment: 'g2-5-a1', role: 'G2', closed: true, at: NOW - HOUR });
  scene.memory(5).write({ look: { at: NOW, commits: 1, files: 0, since: NOW - 3 * HOUR, last: [], asks: null } });
  scene.named();
  scene.close();
  scene.record(4, 'g1-4-a1', { closed: true, at: NOW });
  scene.record(7, 'g2-7-a1', { closed: true, at: NOW + 31 * 24 * HOUR });
  assert.deepEqual(cache.readGateSessions(REPOSITORY, scene.fx.deps).map(({ assignment }) => assignment), ['g2-7-a1'], 'the record is gone');
  const later = scene.named(31 * DAY);
  assert.match(later, /g1-3-a1 on #3 \(no record of it is kept any more; folder work\): 1 commit only on this computer/);
  assert.doesNotMatch(later, /on #[45]/);
  assert.match(scene.gone().join(), /^1,Nothing ended: .*its folder is there and can be read/);
  push();
  assert.doesNotMatch(scene.named(32 * DAY), /on #3/, work);
});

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

// The answer that takes a closed build off the list counts only when it came after the close, and only for a build this
// repository knows (#1546 row 281). Each starts in a worktree whose commit is on `origin`; `seen: false` lets no look finish.
const reopened = ({ fx, tree, record }) => { record(3, 'g1-3-a1', { at: NOW + 20 * MINUTE }); gitIn(fx.work, 'worktree', 'prune'); gitIn(fx.work, 'worktree', 'add', '--quiet', tree, 'feat/work-3'); };
const closedAt = ({ record }, minutes) => record(3, 'g1-3-a1', { closed: true, at: NOW + minutes * MINUTE });
const TOO_EARLY = [
  ['answered, then opened again with a commit and closed a second time', {}, scene => { const { tree, named } = scene; closedAt(scene, 0); remove(tree); named(15); reopened(scene); commitAt(tree, 5, 'After it was opened again'); closedAt(scene, 30); remove(tree); }, /on branch feat\/work-3/],
  ['answered while its record was open, then a commit on its branch from a second folder', {}, scene => {
    const { fx, tree, named } = scene;
    remove(tree);
    named(15);
    const second = path.join(fx.dir, 'tree-b');
    gitIn(fx.work, 'worktree', 'add', '--quiet', '--force', second, 'feat/work-3');
    commitAt(second, 5, 'From a second folder');
    closedAt(scene, 20);
  }, /on branch feat\/work-3/],
  ['answered while its drive was away, back for a while with a commit, and away again', {}, scene => {
    const { fx, tree, named, bind } = scene;
    const link = path.join(fx.dir, 'link');
    const point = target => { fs.rmSync(link, { force: true }); fs.symlinkSync(target, link, 'junction'); };
    point(path.dirname(tree));
    bind(3, 'g1-3-a1', path.join(link, path.basename(tree)));
    named(12);
    point(path.join(fx.dir, 'nowhere'));
    named(45);
    point(path.dirname(tree));
    commitAt(tree, 5, 'While the drive was back');
    point(path.join(fx.dir, 'nowhere'));
    closedAt(scene, 60);
  }, /on branch feat\/work-3/],
  ['never read, its folder moved with git', { seen: false }, scene => { commitAt(scene.tree, 170, 'In the moved folder'); moveTree(scene); closedAt(scene, 0); }],
  ['never read, its worktree removed with git', { seen: false }, scene => { commitAt(scene.tree, 170, 'On its branch'); gitIn(scene.fx.work, 'worktree', 'remove', scene.tree); closedAt(scene, 0); }],
];
for (const [name, { seen = true }, change, words = /g1-3-a1 on #3/] of TOO_EARLY) {
  test(`red-first (#1546 row 281): a closed build stays named: ${name}`, t => {
    const scene = lostBuild(t);
    const tree = scene.worktree();
    onOrigin(scene.fx, refOf(tree));
    scene.git.fail = () => !seen;
    scene.named(-20);
    scene.git.fail = () => false;
    // The programme says who is at work, and this build is not.
    scene.fx.lanes = { in_use: 1, picks: [], chores: { items: [], count: 0 }, held: null, builds: null, blocked: null, working: [{ issue: 5, session: cache.gateSessionHash(CHILD(5)), queue: null, frees: null }] };
    scene.fx.net([]);
    change({ ...scene, tree });
    const list = scene.named(80);
    assert.match(list, /g1-3-a1 on #3/);
    assert.match(list, words);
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
