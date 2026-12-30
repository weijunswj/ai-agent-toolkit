'use strict';

// What a ready pull request holds (landing-route.cjs buildRefusal and readyReport): only its own task's next build
// (INT-TK1467-1). And the automation branches the landing route never takes for task work.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const ROOT = process.env.A2A_SOURCE_ROOT || path.resolve(__dirname, '../..');
const route = require(path.join(ROOT, 'skills/github-program-reconciler/scripts/landing-route.cjs'));
const FIND = args => new (require('../scripts/toolkit-landing-commands.cjs').LandingCommands)().train('find', args);


// INT-TK1467-1 (1A, owner 11 Dec 2026): a ready PR holds only its own task's next build; a build on another
// task starts beside it. Red on 3d869fd: LAND_FIRST refused every new build while any PR was ready.
test('buildRefusal: LAND_FIRST holds only the ready PR\'s own task; other tasks start beside it', () => {
  const ready = [{ number: 3, head: 'a'.repeat(40), tasks: [30] }, { number: 5, head: 'b'.repeat(40), tasks: [50] }];
  assert.equal(route.buildRefusal({ issue: 40, findStep: FIND, ready: [] }), null);
  assert.equal(route.buildRefusal({ issue: 40, findStep: FIND, ready }), null, 'task B builds while task A\'s PR is ready');
  const own = route.buildRefusal({ issue: 30, findStep: FIND, ready });
  assert.equal(own.code, 'LAND_FIRST', 'task A is still held by its own ready PR');
  // The installed copy by its absolute path, with the file find writes (it refuses without one), never
  // the checkout's repo/scripts path, which runs only inside the Toolkit repository.
  assert.match(own.message, /#30's #3 waits to land: #3 at aaaaaaa \(`node "[^"`]+\/repo\/scripts\/toolkit-merge-train\.cjs" find --pr 3 --out <file>`\)\. Builds on other tasks may start beside it\. A fix round/);
  assert.doesNotMatch(own.message, /#5 at|find --pr 5|node repo\/scripts\//, 'only its own ready PR is named');
  const two = route.buildRefusal({ issue: 30, findStep: FIND, ready: [ready[0], { number: 6, head: 'c'.repeat(40), tasks: [30, 60] }] });
  assert.match(two.message, /#30's #3, #6 wait to land: #3 at aaaaaaa .*, #6 at ccccccc/);
  assert.equal(route.buildRefusal({ issue: 60, findStep: FIND, ready: [{ number: 6, head: 'c'.repeat(40), tasks: [30, 60] }] }).code, 'LAND_FIRST', 'a PR of two tasks holds both');
  assert.equal(route.buildRefusal({ issue: 30, findStep: FIND, ready: [{ number: 7, head: 'd'.repeat(40), tasks: [] }] }), null, 'a ready PR no task owns holds no build');
  // A find step it would print but was not given fails loudly, never a checkout path in its place; so do a
  // missing task and a ready PR that does not say whose it is.
  assert.throws(() => route.buildRefusal({ issue: 30, ready }), /findStep/);
  assert.throws(() => route.readyReport({ ready: [{ number: 3, tasks: [30] }] }), /findStep/);
  assert.throws(() => route.buildRefusal({ findStep: FIND }), /the task the build is for/);
  assert.throws(() => route.buildRefusal({ issue: 30, findStep: FIND, ready: [{ number: 3, head: 'a'.repeat(40) }] }), /the tasks it belongs to/);
  assert.throws(() => route.readyReport({ findStep: FIND, ready: [{ number: 3 }] }), /the tasks it belongs to/);
});

test('the automation branches match the branches their writers open, whole', () => {
  const proposal = fs.readFileSync(path.join(ROOT, 'repo/scripts/toolkit-governance-proposal.cjs'), 'utf8');
  const update = /const UPDATE_BRANCH = (\/.+\/);/.exec(proposal);
  assert.ok(update, 'toolkit-governance-proposal.cjs names its UPDATE_BRANCH');
  assert.equal(route.AUTOMATION_BRANCHES[0].toString(), update[1], 'the programme file update branch');
  // shard-timing-pulls.test.cjs opens real branches and proves the refresh knows its own by this pattern.
  const { REFRESH_BRANCH } = require(path.join(ROOT, 'repo/scripts/shard-timing-pulls.cjs'));
  assert.equal(route.AUTOMATION_BRANCHES[1].toString(), REFRESH_BRANCH.toString(), 'the shard timings refresh branch');
});

// The merge train's `ready`, the controller check and the turn-end check show this report. Its `held` names the tasks
// buildRefusal holds, so the line and assign never disagree. PR 1933 G2 L3: the line itself names every ready PR, since
// a reader that shows only the line (the controller check keeps three detail lines) must still name each.
test('readyReport: held matches buildRefusal, and the line names every ready PR, more than three included', () => {
  const ready = [3, 5, 8, 13, 21].map(number => ({ number, head: String(number).padStart(40, 'a'), tasks: [number * 10] }));
  const report = route.readyReport({ findStep: FIND, ready });
  assert.equal(report.line, '5 ready PRs #3 (task #30), #5 (task #50), #8 (task #80), #13 (task #130), #21 (task #210) wait to land first, holding only their own task\'s next build');
  assert.deepEqual(report.held, [30, 50, 80, 130, 210]);
  for (const task of report.held) assert.equal(route.buildRefusal({ issue: task, findStep: FIND, ready }).code, 'LAND_FIRST', `#${task} held`);
  assert.equal(report.steps.length, 5);
  assert.match(report.steps[0], /^#3 at aaaaaaa is ready to land: node "[^"]+\/repo\/scripts\/toolkit-merge-train\.cjs" find --pr 3 --out <file>$/);
  assert.deepEqual(report.ready, ready);
  assert.equal(route.readyReport({ findStep: FIND, ready: [{ number: 1, tasks: [20, 21] }, { number: 2, tasks: [] }] }).line,
    '2 ready PRs #1 (tasks #20, #21), #2 (no task) wait to land first, holding only their own task\'s next build');
  assert.deepEqual(route.readyReport({}), { ready: [], held: [], line: 'no ready PR waits to land', steps: [] });
});
