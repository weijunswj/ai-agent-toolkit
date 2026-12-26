'use strict';

// The controller's own list of builds whose work is only on this computer (#1546; repo/scripts/toolkit-unsaved-work.cjs
// UnsavedBuilds). Each test runs the real turn-end owed check over a temp home, with real git folders for the builders.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const { defaultRunGit } = require('../scripts/toolkit-governance-binding.cjs');
const { memoryOf } = require('../scripts/toolkit-unsaved-work.cjs');
const checkpoint = require('../../skills/github-program-reconciler/scripts/programme-checkpoint.cjs');
const cache = require('../../skills/github-program-reconciler/scripts/programme-attention-cache.cjs');
const { CHILD, HOUR, NOW, SESSION, fixture, iso, reads, sectionOf } = require('./support/owed-check-fixture.cjs');
const { MINUTE, builderFolder } = require('./support/unsaved-build.cjs');

const TITLE = 'Builds whose work is only on this computer';
const REPOSITORY = 'toolkit-test-fixture/owed';

// A controller chat with its finds quiet, and the way to add builders: `build(n, { hours })` gives builder n a commit that
// old, its binding and its gate record; `git` counts the reads.
function controller(t, { working = null } = {}) {
  const fx = fixture(t).controller().net([]);
  fx.writeTranscript();
  const git = { reads: [], fail: () => false };
  let ran = 0;
  Object.assign(fx.deps, { runningClock: () => ran, runGit(args, options) {
    git.reads.push(path.basename(path.dirname(args[1])));
    if (git.takes) ran += git.takes;
    return git.fail(args[1]) ? { status: 128, stdout: Buffer.alloc(0) } : defaultRunGit(args, options);
  } });
  const session = n => `00000000-0000-4000-a000-${String(n).padStart(12, '0')}`;
  const record = (n, assignment, { host = 'claude-code', at = NOW - 5 * HOUR, closed = false, chat = n } = {}) =>
    assert.equal(cache.writeGateSession(REPOSITORY, { issue: n, assignment, host, session: CHILD(chat), closed }, { home: fx.home, now: () => iso(at) }), true);
  const bind = (n, assignment, root, role = 'G1') => checkpoint.writeLocalBinding({ session_hash: checkpoint.sessionHash(session(n)), repository: REPOSITORY, issue: n, assignment, ...(role ? { role } : {}), repo_root: root, bound_at: iso(NOW - 5 * HOUR) }, { home: fx.home });
  const build = (n, { hours, assignment = `g1-${n}-a1`, role = 'G1', ...rest }) => {
    const folder = builderFolder(t, { now: NOW });
    if (hours) folder.commit(hours * 60);
    bind(n, assignment, folder.work, role);
    record(n, assignment, rest);
    return folder;
  };
  if (working) fx.lanes = { in_use: 1, picks: [], chores: { items: [], count: 0 }, held: null, builds: null, blocked: null, working: working.map(n => ({ issue: n, session: cache.gateSessionHash(CHILD(n)), queue: null, frees: null })) };
  if (working) fx.net([]);
  const end = (minutes = 0, input = {}) => { fx.deps.nowMs = NOW + minutes * MINUTE; const seen = git.reads.length; const result = fx.run(input); return { result, list: sectionOf(result, TITLE), unread: reads(result), reads: git.reads.slice(seen) }; };
  return { fx, git, record, bind, build, end, memory: n => memoryOf(checkpoint.sessionHash(session(n)), { home: fx.home }) };
}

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
