'use strict';

// #1030 row 149: find and land read only the checks the merged binding lists, so on 22 Dec 2026 train PR 2271 read
// ready while GitHub blocked it. A train is green only when its listed checks passed at its head and GitHub does not
// hold its merge back; land refuses the rest and names the way out.
// #1030 row 151: a train that still owes its catch-up with main counts as stacked, so it takes joiners whatever its
// checks say at the old head: catchup reruns them anyway.
// Red on the parent (c7ac0cb): find stacked a new train behind the blocked one and the one main moved past, and
// land called the blocked one ready.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const train = require('../scripts/toolkit-merge-train.cjs');
const finder = require('../scripts/toolkit-merge-train-finder.cjs');
const checkFacts = require('./support/check-facts.cjs');
const { fixture, built, MEMBER_BODY, routeFacts } = require('./support/merge-train-fixture.cjs');
const { facts, green, running, sha } = require('./support/landing-facts.cjs');
const { landingRoute, TRAIN_CAP } = require('../../skills/github-program-reconciler/scripts/landing-route.cjs');

const FRONT = { pr: 50, branch: 'toolkit-train/one', members: [1] };
const MAIN = 'e'.repeat(40);

// Runs find with #2 ready and train #50 at the front of the queue: `main` its checks, `own` the train's, `state`
// what GitHub says about merging it, `base` the newest commit of main it holds.
function find(f, { main = running, own = checkFacts.GREEN, state, base = MAIN }) {
  const live = facts(f, { ready: [2], trains: [FRONT], main });
  const value = JSON.parse(fs.readFileSync(live, 'utf8'));
  const at = checkFacts.live(sha(50), own);
  for (const key of ['checks', 'workflow_runs', 'statuses']) value[key] = { ...value[key], ...at[key] };
  Object.assign(value, { main_head: MAIN, merge_bases: { [`${MAIN}...${sha(50)}`]: base }, ...(state ? { merge_states: { 50: state } } : {}) });
  fs.writeFileSync(live, JSON.stringify(value));
  const out = path.join(f.root, 'found.json');
  const result = train.run(['find', '--out', out, '--live', live], f.repo, f.opts);
  const { join, onto } = JSON.parse(fs.readFileSync(out, 'utf8'));
  return { route: join ? 'JOIN' : onto ? 'STACK_ONTO' : 'TRAIN_NEW', pr: (join || onto)?.pr, next: result.next[0] };
}

test('row 149: find counts a front train as green only when GitHub would merge it too', t => {
  const f = fixture(t);
  for (const state of ['clean', 'unstable', 'has_hooks']) assert.deepEqual([state, find(f, { state }).route], [state, 'STACK_ONTO']);
  // Not green, so it still takes joiners while main's checks run: undefined is an answer that could not be read.
  for (const state of ['blocked', 'unknown', 'draft', 'a state GitHub adds later', undefined]) assert.deepEqual([state, find(f, { state }).route], [state, 'JOIN']);
  // GitHub's answer alone makes nothing green.
  assert.equal(find(f, { state: 'clean', own: checkFacts.RUNNING }).route, 'JOIN');
  // Main's checks are done: only a new head moves a blocked train whose listed checks passed, so a join may bring it.
  const blocked = find(f, { state: 'blocked', main: green });
  assert.deepEqual([blocked.route, blocked.pr], ['JOIN', 50]);
  assert.match(blocked.next, new RegExp(`GitHub blocks it at its head ${sha(50).slice(0, 12)} though its listed checks passed, and a join brings a new head, so it takes joiners`));
  // Blocked by its own checks still running, or an answer that says nothing: it lands next, as before.
  assert.equal(find(f, { state: 'blocked', main: green, own: checkFacts.RUNNING }).route, 'STACK_ONTO');
  assert.equal(find(f, { main: green }).route, 'STACK_ONTO');
});

test('row 151: find counts a train that still owes its catch-up as stacked, so the ready pull request joins it', t => {
  const f = fixture(t);
  const old = 'd'.repeat(40);
  for (const main of [running, green]) {
    // GitHub says so, or its head does not hold main's (GitHub answers `behind` only where the rules ask for it).
    for (const given of [{ state: 'behind' }, { state: 'dirty' }, { state: 'clean', base: old }]) {
      const found = find(f, { ...given, main });
      assert.deepEqual([found.route, found.pr], ['JOIN', 50], JSON.stringify(given));
      assert.match(found.next, /it still owes its catch-up with main, which reruns its checks anyway, so it takes joiners/);
    }
  }
  // The rule itself: new_head opens a front train; a failed boarding still closes it, and --next-train passes it by.
  const tip = { pr: 50, branch: 'toolkit-train/one', base: 'main', head: sha(50), aboard: 1, closed: false, new_head: 'why' };
  const route = (change, rest = {}) => landingRoute({ branch: 'main', trains: [{ ...tip, ...change }], ready: [2], maxMembers: TRAIN_CAP, ...rest }).route;
  assert.deepEqual([route({}), route({ new_head: null }), route({ closed: true }), route({}, { nextTrain: true })], ['JOIN', 'STACK_ONTO', 'STACK_ONTO', 'STACK_ONTO']);
});

test('row 149: GitHub\'s merge state is asked again while GitHub works it out, and a failed read is no answer', () => {
  const read = answers => {
    const asked = [];
    const waits = [];
    const state = finder.readMergeState('example/repo', 50, { spawn: (file, args) => { asked.push([file, ...args]); return answers.shift(); }, wait: ms => waits.push(ms) });
    return { state, asked, waits };
  };
  const says = text => ({ status: 0, stdout: `${text}\n` });
  assert.deepEqual(read([says('clean')]), { state: 'clean', asked: [['gh', 'api', 'repos/example/repo/pulls/50', '--jq', '.mergeable_state']], waits: [] });
  const late = read([says('unknown'), says('unknown'), says('blocked')]);
  assert.deepEqual([late.state, late.waits], ['blocked', [2000, 2000]]);
  assert.equal(read([says('unknown'), says('unknown'), says('unknown')]).state, 'unknown');
  assert.equal(read([{ status: 1, stdout: '', stderr: 'HTTP 502' }]).state, null);
});

test('row 149: land refuses a train GitHub does not call ready to merge, naming the way out', t => {
  const f = fixture(t);
  const one = f.branch('pr-1', { 'b.txt': 'b\n' });
  const { result, out } = built(f, [f.member(1, one)]);
  const short = result.head.slice(0, 12);
  const land = (state, own = checkFacts.GREEN) => {
    const live = path.join(f.root, 'land.json');
    fs.writeFileSync(live, JSON.stringify({ default_branch: 'main', ...routeFacts(result.head, [[1, one]]), merge_states: { 50: state }, ...checkFacts.live(result.head, own),
      50: { state: 'OPEN', base: 'main', branch: 'toolkit-train/one', head: result.head, body: MEMBER_BODY }, 1: { state: 'OPEN', head: one, body: MEMBER_BODY } }));
    return train.run(['land', '--manifest', out, '--pr', '50', '--head', result.head, '--main', 'main', '--live', live], f.repo, f.opts);
  };
  assert.equal(land('unstable').ok, true);
  const blocked = land('blocked');
  assert.equal(blocked.ok, false);
  assert.equal(blocked.merge, null);
  assert.equal(blocked.problems.length, 1, blocked.problems.join('\n'));
  assert.match(blocked.problems[0], new RegExp(`^GitHub does not call train #50 ready to merge at ${short} \\(blocked\\) though its listed checks passed: another rule of GitHub's holds it, which its pull request page names \\(https://github\\.com/example/repo/pull/50\\): a check the merged binding does not list \\(gh pr checks 50 shows it\\), or one that is no check, such as code quality, a review or an open conversation\\. Clear it there, then land again; if only a new head can clear it, the train takes joiners again: run find .* build --manifest .* --branch toolkit-train/one-r2 --replaces 50 `));
  assert.match(land('behind').problems[0], /\(the default branch moved past it\): fetch, then run catchup on its branch \(node ".*" catchup --manifest .* --branch toolkit-train\/one\) and push it/);
  assert.deepEqual(land(null).problems, [`GitHub does not call train #50 ready to merge at ${short} (its answer could not be read): run land again shortly`]);
  // Its own checks still running is the one reason named: GitHub blocks it for the same one.
  const waits = land('blocked', checkFacts.RUNNING);
  assert.equal(waits.problems.length, 1, waits.problems.join('\n'));
  assert.match(waits.problems[0], /required checks are not green/);
});
