'use strict';

// Of two ready pull requests, one that can merge as it is goes first, alone (#1807 row 224), and two at the very same
// commit are told apart before a train is built (row 237). Red before: the one that held main's newest commit and needed
// no version bump was sent to a train with the other, which cost it a new CI run, and the two at one commit got a train
// that build then refused with no way out named.
const assert = require('node:assert/strict');
const path = require('node:path');
const test = require('node:test');
const train = require('../scripts/toolkit-merge-train.cjs');
const { LiveFacts } = require('../scripts/toolkit-merge-train-finder.cjs');
const { LoneLanding } = require('../scripts/toolkit-lone-landing.cjs');
const { landingRoute } = require('../../skills/github-program-reconciler/scripts/landing-route.cjs');
const { fixture } = require('./support/merge-train-fixture.cjs');
const { besides, facts, green, running, sha } = require('./support/landing-facts.cjs');

const merge = (f, live, number) => new LoneLanding({ cwd: f.repo, ...f.opts, facts: repository => new LiveFacts(live, repository) }).merge('example/repo', number);
const find = (f, live) => train.run(['find', '--live', live, '--out', path.join(f.root, 'found.json')], f.repo, f.opts);
const TOGETHER = /is ready too, so #\d lands with a merge train, not alone \(TRAIN_NEW\)/;
const AFTER = /^#4 is ready too, holds the newest main and needs no version bump, so it goes first, alone, and #2 after it\. Run node /;

// main moved on from `old`: those in `on` hold its newest commit, those in `behind` the one before.
function open(t, { on = [], behind = [], files = {}, bump = false, ...state }) {
  const f = fixture(t), old = f.main;
  const added = { 'newer.txt': 'newer\n', ...(bump ? { 'repo/scripts/bump-version.cjs': '' } : {}) };
  for (const [name, text] of Object.entries(added)) f.write(name, text);
  f.git('add', '--all');
  f.git('commit', '--quiet', '-m', 'newer');
  const main = f.git('rev-parse', 'HEAD');
  f.git('update-ref', 'refs/remotes/origin/main', main);
  const heads = { ...besides(f.repo, main, on), ...besides(f.repo, old, behind) };
  for (const [number, more] of Object.entries(files)) {
    f.git('switch', '--quiet', '--create', `work-${number}`, main);
    for (const [name, text] of Object.entries(more)) f.write(name, text);
    f.git('add', '--all');
    f.git('commit', '--quiet', '-m', 'work');
    heads[number] = f.git('rev-parse', 'HEAD');
    f.git('switch', '--quiet', 'main');
  }
  return { f, live: facts(f, { ready: [...on, ...behind, ...Object.keys(files).map(Number)].sort(), heads, main_head: main, ...state }), main };
}
const NOTE = { 'repo/docs/changelog.d/pr-4.md': '### Fixed\n\n- A change.\n' };

test('one that holds main and needs no bump lands alone, the one behind comes after it, and find names it first', t => {
  const { f, live } = open(t, { on: [4], behind: [2] });
  assert.equal(merge(f, live, 4), null);
  assert.match(merge(f, live, 2), AFTER);
  const found = find(f, live);
  assert.deepEqual([found.written, found.ready], [false, ['#4']]);
  assert.match(found.next[0], /^merge #4 alone at .*: it holds the newest main and needs no version bump, so it goes first; run find again for #2 once it landed$/);
  assert.equal(found.next.at(-1), 'the queue numbers could not be read, so of those that can go first, the one with the lowest pull request number does');
});

// Alone, #4 would land #2's work with nobody told what #2 asks for; the other way round it stays behind.
test('one that brings the work of another ready one goes with it, and the one below may go first', t => {
  const { f, main } = open(t, {}), low = besides(f.repo, main, [2])[2], heads = { 2: low, 4: f.git('commit-tree', `${low}^{tree}`, '-p', low, '-m', 'more') };
  const both = facts(f, { ready: [2, 4], heads, main_head: main });
  assert.match(merge(f, both, 4), /^#2 is ready too, holds the newest main and needs no version bump, so it goes first, alone, and #4 after it\./);
  assert.equal(merge(f, both, 2), null);
  assert.match(find(f, both).next[0], /^merge #2 alone at .*run find again for #4 once it landed$/);
  // Another account failed the one below, which counts as ready only because its work comes along: neither goes first.
  const failed = facts(f, { ready: [2, 4], failed: [2], heads, main_head: main });
  for (const number of [2, 4]) assert.match(merge(f, failed, number), TOGETHER);
  assert.doesNotMatch(find(f, failed).next.join('\n'), /^merge #/m);
});

test('of two that can both merge as they are, whichever is merged goes, and find names the first of the queue', t => {
  const { f, live } = open(t, { on: [2, 4] });
  for (const number of [2, 4]) assert.equal(merge(f, live, number), null);
  assert.match(find(f, live).next[0], /^merge #2 alone at /);
});

// What must go on as it did: each is refused alone.
const STAY = {
  'two both behind main': [{ behind: [2, 4] }, TOGETHER],
  'its changelog note needs a version bump': [{ behind: [2], files: { 4: NOTE }, bump: true }, TOGETHER],
  'main\'s checks run': [{ on: [4], behind: [2], main: running }, /\(TRAIN_NEW\)/],
  'a train is open': [{ on: [4], behind: [2], trains: [{ pr: 50, branch: 'toolkit-train/one', members: [1] }] }, /train #50 is open/],
  'another one is landing': [{ on: [4], behind: [2], lone: [[3, running]] }, /#3 is landing now/],
  'its commit is not in this folder': [{ on: [], behind: [2, 4], heads: { 2: sha(2), 4: sha(4) } }, TOGETHER],
};
for (const [what, [state, refused]] of Object.entries(STAY)) test(`as before: ${what}`, t => {
  const { f, live } = open(t, state);
  assert.match(merge(f, live, 4) || 'it goes', refused);
  assert.doesNotMatch(find(f, live).next.join('\n'), /^merge #/m);
});

test('a changelog note in a repository with no bump command of its own needs none', t => {
  const { f, live } = open(t, { behind: [2], files: { 4: NOTE } });
  assert.equal(merge(f, live, 4), null);
});

test('one ready beside a landing past its checks goes as it did', t => {
  const { f, live } = open(t, { on: [4], lone: [[3, green]] });
  assert.equal(merge(f, live, 4), null);
});

test('the route asks whether one can merge as it is only where two are ready and main is free', () => {
  const asked = [], asItIs = number => { asked.push(number); return number === 4; };
  const route = state => { const { route: name, board, later } = landingRoute({ branch: 'main', maxMembers: 9, asItIs, ready: [2, 4, 6], ...state }); return [name, board, later]; };
  assert.deepEqual(route({}), ['LAND_ALONE', [4], [2, 6]]);
  assert.deepEqual(asked.splice(0), [2, 4]);
  for (const state of [{ mainRunning: true }, { lone: [3] }, { trains: [{ pr: 50, branch: 'toolkit-train/one', base: 'main', aboard: 1 }] }]) assert.notEqual(route(state)[0], 'LAND_ALONE');
  assert.equal(route({ ready: [2] })[0], 'LAND_ALONE');
  assert.deepEqual(asked, []);
});

test('two at the very same commit: each step says to close one or make it a draft', t => {
  const { f, main } = open(t, {}), same = besides(f.repo, main, [2])[2];
  const both = facts(f, { ready: [2, 4, 6], heads: { 2: same, 4: same, 6: sha(6) }, main_head: main });
  const SAME = /#2, #4 are at the very same commit, so merging one lands both: get any failed review of either answered, then close one of them or make it a draft(?:, then|\. Then) run /;
  for (const number of [2, 4]) assert.match(merge(f, both, number), SAME);
  const found = find(f, both);
  assert.deepEqual(found.next.filter(line => SAME.test(line)).length, 1);
  assert.deepEqual(found.ready, ['#6']);
  // A manifest that names both all the same.
  const manifest = f.manifestFile({ members: [f.member(2, same), f.member(4, same)] }, 'same.json');
  assert.throws(() => train.run(['build', '--manifest', manifest, '--branch', 'toolkit-train/one', '--live', both], f.repo, f.opts), /shares its head with another member, so merging one lands both: get any failed review of either answered, then close one of them or make it a draft/);
});
