'use strict';

// #1030, 13 Dec 2026: with train PR 2078 stacked on open train PR 2077, find said "join #2076 to train
// #2078", but join verified the stacked train against a fresh build on main, so 2077's member merge and
// bump read as foreign commits and nothing joined. find and join now agree: join judges a stacked train
// from the head of the train it stacks on (its manifest's onto, which build records), and once that train
// lands and this one catches up, from main as before. Red on the parent: the stacked join refused.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const train = require('../scripts/toolkit-merge-train.cjs');
const { fixture, built } = require('./support/merge-train-fixture.cjs');
const checkFacts = require('./support/check-facts.cjs');

// The route stamps' model, read from the stack registry's owner-claude stack rather than copied here.
const REGISTRY = require('../contracts/controller-kernel/stack-registry-v3.json');
const MODEL = (function find(node) {
  if (!node || typeof node !== 'object') return null;
  return node['owner-claude'] || Object.values(node).map(find).find(Boolean) || null;
}(REGISTRY)).routes.BUILDER.model;
const G2_STAMP = `Route: host-verified ${MODEL}/xhigh pin=owner-claude/opus`;
const G1_STAMP = `Route: host-verified ${MODEL}/high pin=owner-claude/BUILDER`;
const green = [{ id: 1, name: 'validate', status: 'completed', conclusion: 'success' }];
const running = [{ id: 9, name: 'validate', status: 'in_progress', conclusion: null }];
const read = file => JSON.parse(fs.readFileSync(file, 'utf8'));

// find's --live facts (also join's): ready pull requests with a G2 PASS at their heads, and the open trains.
function facts(f, name, { ready = [], trains = [], main = green }) {
  const pulls = ready.map(([number, head]) => ({ number, draft: false, user: { login: 'example-builder' }, base: { ref: 'main' }, head: { sha: head, ref: `pr-${number}`, repo: { full_name: 'example/repo' } }, body: `Change ${number}.\n\n${G1_STAMP}\nBump: patch\nUAT: NOT_REQUIRED (internal)\n\nRefs #${number + 100}` }));
  for (const entry of trains) {
    const table = entry.members.map(([pr, sha]) => `| #${pr} | \`${sha}\` | NORMAL | patch | x |`).join('\n');
    pulls.push({ number: entry.pr, draft: false, user: { login: 'example-builder' }, base: { ref: entry.base || 'main' }, head: { ref: entry.branch, sha: entry.head, repo: { full_name: 'example/repo' } }, body: `## Merge train\n\n| Member | Reviewed head | Tier | Bump | Review |\n|---|---|---|---|---|\n${table}\n` });
  }
  const file = path.join(f.root, `${name}.json`);
  fs.writeFileSync(file, JSON.stringify({
    default_branch: 'main', viewer: 'example-builder', pulls, ...checkFacts.live(null, main),
    comments: Object.fromEntries(ready.map(([number, head]) => [number, [{ body: `Toolkit-G2: PASS ${head} tier=NORMAL\n${G2_STAMP}\nLows: 0\nMediums: 0`, user: { login: 'example-builder' }, author_association: 'OWNER', created_at: '2026-12-13T00:01:00.000Z' }]])),
    ...checkFacts.liveAll(ready.map(([, head]) => [head, green])),
    files: Object.fromEntries(ready.map(([number]) => [number, [`f${number}.txt`]])),
  }));
  return file;
}

const find = (f, live, name) => {
  const out = path.join(f.root, `${name}.json`);
  const result = train.run(['find', '--out', out, '--live', live], f.repo, f.opts);
  assert.equal(result.written, true, JSON.stringify(result));
  return { result, out, manifest: read(out) };
};

// Train #50 on main holding #1, and train #51 stacked on it holding #2: the 2077 and 2078 shape.
function stackedTrains(f) {
  const one = f.branch('pr-1', { 'b.txt': 'b\n' });
  const two = f.branch('pr-2', { 'c.txt': 'c\n' });
  const first = built(f, [f.member(1, one)]);
  assert.equal(first.result.ok, true, JSON.stringify(first.result));
  const out = path.join(f.root, 'two.json');
  const onto = { pr: 50, branch: 'toolkit-train/one', head: first.result.head };
  const second = train.run(['build', '--manifest', f.manifestFile({ onto, members: [f.member(2, two)] }, 'two-in.json'), '--branch', 'toolkit-train/two', '--main', 'main', '--live', first.open, '--out', out], f.repo, f.opts);
  assert.equal(second.ok, true, JSON.stringify(second));
  assert.equal(second.stacked, true);
  const trains = [
    { pr: 50, branch: 'toolkit-train/one', head: first.result.head, members: [[1, one]] },
    { pr: 51, branch: 'toolkit-train/two', base: 'toolkit-train/one', head: second.head, members: [[2, two]] },
  ];
  return { one, two, first, second, out, onto, trains };
}

test('find offers a join to a train stacked on an open train, and join takes it; after catchup it joins on main', t => {
  const f = fixture(t);
  const { first, second, out, onto, trains } = stackedTrains(f);
  const three = f.branch('pr-3', { 'd.txt': 'd\n' });

  // Stacked shape: find writes the join to #51, which waits behind #50.
  const live = facts(f, 'stacked', { ready: [[3, three]], trains });
  const found = find(f, live, 'found-stacked');
  assert.deepEqual(found.manifest.join, { pr: 51, branch: 'toolkit-train/two', head: second.head });
  assert.match(found.result.next[0], /^join #3 to train #51 .*it waits behind another train/);
  const joined = train.run(['join', '--manifest', out, '--add', found.out, '--main', 'main', '--live', live], f.repo, f.opts);
  assert.equal(joined.ok, true, JSON.stringify(joined));
  assert.deepEqual(joined.joined, [3]);
  assert.equal(joined.bump, null, 'a stacked train takes no bump until catchup');
  assert.equal(f.git('merge-base', '--is-ancestor', second.head, 'toolkit-train/two'), '', 'forward only');
  const stacked = read(out);
  assert.deepEqual([stacked.stacked, stacked.onto, stacked.members.map(member => member.pr)], [true, onto, [2, 3]]);

  // #50 lands; #51 catches up on main, takes its bump and verifies with both members.
  f.git('merge', '--quiet', '--no-ff', '--no-edit', first.result.head);
  const caught = train.catchup(f.repo, stacked, { main: 'main', out, branch: 'toolkit-train/two' });
  assert.equal(caught.ok, true, JSON.stringify(caught));
  const verified = train.run(['verify', '--manifest', out, '--head', caught.head, '--main', 'main'], f.repo, f.opts);
  assert.equal(verified.ok, true, verified.problems.join('\n'));
  assert.deepEqual(verified.members, [2, 3]);

  // Caught-up shape: no longer stacked, it is judged on main, as before (the 13 Dec join after 2077 landed).
  const four = f.branch('pr-4', { 'e.txt': 'e\n' });
  const front = [{ pr: 51, branch: 'toolkit-train/two', head: caught.head, members: [[2, trains[1].members[0][1]], [3, three]] }];
  const liveFront = facts(f, 'front', { ready: [[4, four]], trains: front, main: running });
  const foundFront = find(f, liveFront, 'found-front');
  assert.deepEqual(foundFront.manifest.join, { pr: 51, branch: 'toolkit-train/two', head: caught.head });
  const again = train.run(['join', '--manifest', out, '--add', foundFront.out, '--main', 'main', '--live', liveFront], f.repo, f.opts);
  assert.equal(again.ok, true, JSON.stringify(again));
  assert.deepEqual(again.joined, [4]);
  assert.notEqual(again.bump, null, 'on main the train re-bumps once');
  const final = train.run(['verify', '--manifest', out, '--head', again.head, '--main', 'main'], f.repo, f.opts);
  assert.equal(final.ok, true, final.problems.join('\n'));
});

// #1030, 21 Dec 2026: train PR 2237 was stacked on train PR 2236 by a build with no --out, so the manifest
// join read was find's own: it names the train below ("onto") but not "stacked". find said to join #2229 to
// 2237, and join judged the train from main: 2236's member merge and bump read as foreign commits and "the
// train has no bump commit". join and verify now take a recorded onto that the train holds as the train
// below, so verify's only refusal is the bump catchup adds. Red on the parent: the join refused, and verify
// read the train below as foreign commits.
test('a train stacked by a build with no --out joins and verifies from the train below its manifest\'s onto', t => {
  const f = fixture(t);
  const one = f.branch('pr-1', { 'b.txt': 'b\n' });
  const two = f.branch('pr-2', { 'c.txt': 'c\n' });
  const first = built(f, [f.member(1, one)]);
  assert.equal(first.result.ok, true, JSON.stringify(first.result));
  assert.notEqual(first.result.bump, null, 'the train below ends in its bump, as 2236 did');
  // find's manifest for #2: the open train #50 to stack onto, and no "stacked" (build writes that only to --out).
  const onto = { pr: 50, branch: 'toolkit-train/one', head: first.result.head };
  const manifest = f.manifestFile({ onto, members: [f.member(2, two)] }, 'found-two.json');
  const second = train.run(['build', '--manifest', manifest, '--branch', 'toolkit-train/two', '--main', 'main', '--live', first.open], f.repo, f.opts);
  assert.equal(second.ok, true, JSON.stringify(second));
  assert.equal(second.stacked, true);
  assert.equal(read(manifest).stacked, undefined, 'the live shape: the manifest says onto, not stacked');

  const verifyAt = head => train.run(['verify', '--manifest', manifest, '--head', head, '--main', 'main'], f.repo, f.opts);
  const NO_BUMP = ['the train has no bump commit: build it on main, or run catchup on a stacked train, before verify'];
  const before = verifyAt(second.head);
  assert.deepEqual([before.ok, before.problems], [false, NO_BUMP], 'judged from the train below, it owes only the bump catchup adds');
  assert.deepEqual([before.members, before.main, before.stacked_on], [[2], first.result.head, { pr: 50, head: first.result.head }]);

  const three = f.branch('pr-3', { 'd.txt': 'd\n' });
  const trains = [
    { pr: 50, branch: 'toolkit-train/one', head: first.result.head, members: [[1, one]] },
    { pr: 51, branch: 'toolkit-train/two', base: 'toolkit-train/one', head: second.head, members: [[2, two]] },
  ];
  const live = facts(f, 'no-out', { ready: [[3, three]], trains });
  const found = find(f, live, 'found-three');
  assert.deepEqual(found.manifest.join, { pr: 51, branch: 'toolkit-train/two', head: second.head });
  const joined = train.run(['join', '--manifest', manifest, '--add', found.out, '--main', 'main', '--live', live], f.repo, f.opts);
  assert.equal(joined.ok, true, JSON.stringify(joined));
  assert.deepEqual(joined.joined, [3]);
  assert.equal(joined.bump, null, 'a stacked train takes no bump until catchup');
  const after = read(manifest);
  assert.deepEqual([after.stacked, after.onto, after.members.map(member => member.pr)], [true, onto, [2, 3]], 'join records it as stacked for catchup and land');
  assert.match(joined.next[0], /^push toolkit-train\/two \(no force: it only moved forward\), update the train pull request body from body, then wait for CI\. It stacks on train #50: once that lands, catchup gives it its bump, then verify$/);
  const verified = verifyAt(joined.head);
  assert.deepEqual([verified.ok, verified.problems, verified.members], [false, NO_BUMP, [2, 3]]);

  // #50 lands; #51 catches up on main, takes its bump and is judged from main again.
  f.git('merge', '--quiet', '--no-ff', '--no-edit', first.result.head);
  const caught = train.run(['catchup', '--manifest', manifest, '--branch', 'toolkit-train/two', '--main', 'main'], f.repo, f.opts);
  assert.equal(caught.ok, true, JSON.stringify(caught));
  const landed = verifyAt(caught.head);
  assert.equal(landed.ok, true, landed.problems.join('\n'));
  assert.equal(landed.main, f.git('rev-parse', 'main'));
});

// A train built on main beside an open train (--separate) keeps find's onto in its input manifest: that
// onto is not inside the train, so the train is judged from main as before.
test('an onto the train does not hold is no train below: verify judges a train built beside it from main', t => {
  const f = fixture(t);
  const one = f.branch('pr-1', { 'b.txt': 'b\n' });
  const two = f.branch('pr-2', { 'c.txt': 'c\n' });
  const first = built(f, [f.member(1, one)]);
  const manifest = f.manifestFile({ onto: { pr: 50, branch: 'toolkit-train/one', head: first.result.head }, members: [f.member(2, two)] }, 'beside.json');
  const beside = train.run(['build', '--manifest', manifest, '--branch', 'toolkit-train/beside', '--main', 'main', '--live', first.open, '--separate', 'a test of a train beside another'], f.repo, f.opts);
  assert.equal(beside.ok, true, JSON.stringify(beside));
  assert.equal(beside.stacked, false);
  const verified = train.run(['verify', '--manifest', manifest, '--head', beside.head, '--main', 'main'], f.repo, f.opts);
  assert.equal(verified.ok, true, verified.problems.join('\n'));
  assert.equal(verified.main, f.git('rev-parse', 'main'));
});

test('a stacked join refuses an onto that is not the train below, and one with no onto; build --onto records it', t => {
  const f = fixture(t);
  const { two, first, second, out, trains } = stackedTrains(f);
  const three = f.branch('pr-3', { 'd.txt': 'd\n' });
  const live = facts(f, 'stacked', { ready: [[3, three]], trains });
  const add = f.manifestFile({ join: { pr: 51, branch: 'toolkit-train/two', head: second.head }, members: [f.member(3, three)] }, 'add.json');
  const manifest = read(out);

  // A hand-written commit on #50's head under #2's boarding, with the manifest's onto moved up to it, would
  // verify from there: only a head on main or inside #50's open head is the train below.
  f.git('switch', '--quiet', '-c', 'toolkit-train/forged', first.result.head);
  f.write('hand.txt', 'not reviewed\n');
  f.git('add', 'hand.txt');
  f.git('commit', '--quiet', '-m', 'hand-written');
  const hand = f.git('rev-parse', 'HEAD');
  f.git('merge', '--quiet', '--no-ff', '--no-edit', '-m', `Merge train: board #2 at ${two.slice(0, 12)}`, two);
  const forgedHead = f.git('rev-parse', 'HEAD');
  f.git('switch', '--quiet', 'main');
  const forged = path.join(f.root, 'forged.json');
  fs.writeFileSync(forged, JSON.stringify({ ...manifest, onto: { ...manifest.onto, head: hand } }));
  const forgedAdd = f.manifestFile({ join: { pr: 51, branch: 'toolkit-train/forged', head: forgedHead }, members: [f.member(3, three)] }, 'forged-add.json');
  const refused = train.run(['join', '--manifest', forged, '--add', forgedAdd, '--main', 'main', '--live', live], f.repo, f.opts);
  assert.equal(refused.ok, false, JSON.stringify(refused));
  assert.deepEqual(refused.problems, ['nothing joined', `this train stacks on train #50 at ${hand.slice(0, 12)}, which is not on main and not inside #50's open head ${first.result.head.slice(0, 12)}: git fetch origin toolkit-train/one and join again; if it still refuses, #50 was rebuilt under this train, so close this train and run find for its members, which boards them behind the open train`]);
  assert.equal(f.git('rev-parse', 'toolkit-train/forged'), forgedHead, 'nothing moved');
  // #50 closed (rebuilt elsewhere): its old head is no base any more.
  const closed = facts(f, 'closed', { ready: [[3, three]], trains: [trains[1]] });
  const gone = train.run(['join', '--manifest', out, '--add', add, '--main', 'main', '--live', closed], f.repo, f.opts);
  assert.equal(gone.ok, false);
  assert.match(gone.problems.join('\n'), /this train stacks on train #50 at [0-9a-f]{12}, which is not on main, and #50 is no open train of ours: the train under it was rebuilt or closed, so close this train and run find for its members/);
  assert.equal(f.git('rev-parse', 'toolkit-train/two'), second.head, 'nothing moved');

  // A stacked manifest with no onto (built before build recorded it) says how to join instead.
  const bare = path.join(f.root, 'bare.json');
  const noOnto = { ...manifest };
  delete noOnto.onto;
  fs.writeFileSync(bare, JSON.stringify(noOnto));
  assert.throws(() => train.run(['join', '--manifest', bare, '--add', add, '--main', 'main', '--live', live], f.repo, f.opts),
    /this train is stacked, but its manifest does not name the train it stacks on \("onto"\).*catch this one up \(catchup\), then run find and join again/);

  // build --onto (no onto in the manifest) records the open train at that head, so its joins work too.
  const five = f.branch('pr-5', { 'g.txt': 'g\n' });
  const byFlag = path.join(f.root, 'by-flag.json');
  const flagged = train.run(['build', '--manifest', f.manifestFile({ members: [f.member(5, five)] }, 'flag-in.json'), '--branch', 'toolkit-train/flag', '--main', 'main',
    '--onto', trains[0].head, '--live', facts(f, 'front-only', { trains: [trains[0]] }), '--out', byFlag], f.repo, f.opts);
  assert.equal(flagged.ok, true, JSON.stringify(flagged));
  assert.deepEqual(read(byFlag).onto, { pr: 50, branch: 'toolkit-train/one', head: trains[0].head });
});

// PR 2081 G2 L1: a stacked join's onto naming the joined train itself let a hand-written commit already
// pushed into that train pass as the train below. Red on the parent: the join went through.
test('a stacked join refuses an onto that names the train being joined', t => {
  const f = fixture(t);
  const { two, first, out, trains } = stackedTrains(f);
  const three = f.branch('pr-3', { 'd.txt': 'd\n' });
  const manifest = read(out);

  // #51 rebuilt by hand on a commit of its own under #2's boarding, and pushed: its open head holds that commit.
  f.git('switch', '--quiet', '--detach', first.result.head);
  f.write('hand.txt', 'not reviewed\n');
  f.git('add', 'hand.txt');
  f.git('commit', '--quiet', '-m', 'hand-written');
  const hand = f.git('rev-parse', 'HEAD');
  f.git('merge', '--quiet', '--no-ff', '--no-edit', '-m', `Merge train: board #2 at ${two.slice(0, 12)}`, two);
  const pushed = f.git('rev-parse', 'HEAD');
  f.git('switch', '--quiet', 'main');
  f.git('branch', '--force', 'toolkit-train/two', pushed);
  const live = facts(f, 'self', { ready: [[3, three]], trains: [trains[0], { ...trains[1], head: pushed }] });
  const add = f.manifestFile({ join: { pr: 51, branch: 'toolkit-train/two', head: pushed }, members: [f.member(3, three)] }, 'self-add.json');
  const refusal = /this train's manifest says it stacks on train #(51|52) \(toolkit-train\/(two|elsewhere)\), which is the train being joined \(#51, toolkit-train\/two\), so its own commits would pass as the train below: nothing joined/;
  // The joined train's number or its branch: either names it.
  for (const onto of [{ pr: 51, branch: 'toolkit-train/two', head: hand }, { pr: 52, branch: 'toolkit-train/two', head: hand }, { pr: 51, branch: 'toolkit-train/elsewhere', head: hand }]) {
    const self = path.join(f.root, `self-${onto.pr}-${onto.branch.split('/')[1]}.json`);
    fs.writeFileSync(self, JSON.stringify({ ...manifest, onto }));
    assert.throws(() => train.run(['join', '--manifest', self, '--add', add, '--main', 'main', '--live', live], f.repo, f.opts), refusal);
    assert.equal(f.git('rev-parse', 'toolkit-train/two'), pushed, 'nothing moved');
  }
});

// #1030 row 144: PR 2240 made join and verify judge a stacked train from the train below, but eject still ran
// its check from main, so the train below's member merge and bump read as foreign commits and nothing was
// ejected. eject now judges it as join does, for build's --out manifest and for find's (onto, no stacked).
// Red on the parent: both ejects refused.
for (const shape of ['--out', 'find']) {
  test(`eject takes a member off a train stacked on an open train (${shape} manifest), judged from the train below`, t => {
    const f = fixture(t);
    const one = f.branch('pr-1', { 'b.txt': 'b\n' });
    const two = f.branch('pr-2', { 'c.txt': 'c\n' });
    const three = f.branch('pr-3', { 'd.txt': 'd\n' });
    const first = built(f, [f.member(1, one)]);
    const onto = { pr: 50, branch: 'toolkit-train/one', head: first.result.head };
    const manifest = f.manifestFile({ onto, members: [f.member(2, two), f.member(3, three)] }, 'stacked-in.json');
    const out = path.join(f.root, 'stacked.json');
    const second = train.run(['build', '--manifest', manifest, '--branch', 'toolkit-train/two', '--main', 'main', '--live', first.open, ...(shape === '--out' ? ['--out', out] : [])], f.repo, f.opts);
    assert.deepEqual([second.ok, second.stacked], [true, true], JSON.stringify(second));
    const file = shape === '--out' ? out : manifest;
    assert.equal(read(file).stacked, shape === '--out' ? true : undefined);

    const ejected = train.run(['eject', '--manifest', file, '--branch', 'toolkit-train/two', '--pr', '2', '--reason', 'red CI', '--main', 'main'], f.repo, f.opts);
    assert.equal(ejected.ok, true, JSON.stringify(ejected));
    assert.deepEqual([ejected.members, ejected.bump], [[3], null], 'a stacked train takes no bump until catchup');
    assert.equal(f.git('merge-base', '--is-ancestor', second.head, 'toolkit-train/two'), '', 'forward only');
    assert.match(ejected.next[0], /^push toolkit-train\/two \(no force\), then wait for CI; it stacks on train #50: once that lands, catchup gives it its bump, then verify; #2 stays open/);
    const after = read(file);
    assert.deepEqual([after.stacked, after.onto, after.members.map(member => member.pr), after.ejected.map(entry => entry.pr)], [true, onto, [3], [2]]);

    // #50 lands; the train catches up on main with its bump and verifies with #3 alone.
    f.git('merge', '--quiet', '--no-ff', '--no-edit', first.result.head);
    const caught = train.run(['catchup', '--manifest', file, '--branch', 'toolkit-train/two', '--main', 'main'], f.repo, f.opts);
    assert.equal(caught.ok, true, JSON.stringify(caught));
    const verified = train.run(['verify', '--manifest', file, '--head', caught.head, '--main', 'main'], f.repo, f.opts);
    assert.equal(verified.ok, true, verified.problems.join('\n'));
    assert.deepEqual(verified.members, [3]);
  });
}

// PR 2240 G2 L1 (#1030 row 145): a stacked train whose members carry no changelog notes owes no bump, so verify,
// judged from the train below, said ok though the train cannot land before catchup; and land, once the train
// below landed, said to rebuild on main where catchup is the step. Red on the parent: verify passed both times,
// and land named the rebuild.
test('verify refuses a stacked train that owes no bump, and land names catchup, not a rebuild', t => {
  const f = fixture(t);
  const one = f.branch('pr-1', { 'b.txt': 'b\n' });
  const two = f.branch('pr-2', { 'c.txt': 'c\n' }, null);
  const first = built(f, [f.member(1, one)]);
  const onto = { pr: 50, branch: 'toolkit-train/one', head: first.result.head };
  const manifest = f.manifestFile({ onto, members: [f.member(2, two)] }, 'found-two.json');
  const second = train.run(['build', '--manifest', manifest, '--branch', 'toolkit-train/two', '--main', 'main', '--live', first.open], f.repo, f.opts);
  assert.deepEqual([second.ok, second.stacked], [true, true], JSON.stringify(second));
  const STACKED = ['the train is stacked on train #50 and has no bump yet, so it cannot land: catch it up on main first (once train #50 lands, run catchup on this train\'s branch), then verify'];
  const verifyAt = () => train.run(['verify', '--manifest', manifest, '--head', second.head, '--main', 'main'], f.repo, f.opts);
  const open = verifyAt();
  assert.deepEqual([open.ok, open.problems, open.stacked_on], [false, STACKED, { pr: 50, head: first.result.head }], 'the train below is still open');

  f.git('merge', '--quiet', '--no-ff', '--no-edit', first.result.head);
  const landed = verifyAt();
  assert.deepEqual([landed.ok, landed.problems], [false, STACKED], 'the train below landed, and this one has not caught up');
  const live = path.join(f.root, 'live.json');
  fs.writeFileSync(live, JSON.stringify({ default_branch: 'main', ...checkFacts.live(second.head, checkFacts.GREEN), merge_states: { 51: 'clean' }, 51: { state: 'OPEN', base: 'main', head: second.head, body: 'Change.\n\nUAT: NOT_REQUIRED (internal)\n' }, 2: { state: 'OPEN', head: two, body: 'Change.\n\nUAT: NOT_REQUIRED (internal)\n' } }));
  const landing = train.run(['land', '--manifest', manifest, '--pr', '51', '--head', second.head, '--main', 'main', '--live', live], f.repo, f.opts);
  assert.deepEqual([landing.ok, landing.problems], [false, [`${STACKED[0]} and land`]]);

  // Caught up, it verifies.
  const caught = train.run(['catchup', '--manifest', manifest, '--branch', 'toolkit-train/two', '--main', 'main'], f.repo, f.opts);
  assert.equal(caught.ok, true, JSON.stringify(caught));
  const done = train.run(['verify', '--manifest', manifest, '--head', caught.head, '--main', 'main'], f.repo, f.opts);
  assert.equal(done.ok, true, done.problems.join('\n'));
});

// INT-TK1030-5 (the owner, 22 Dec 2026, narrowing INT-TK1030-4 for row 146): a green train closes to new pull
// requests only when it is next to merge, so only a train based on main. A train stacked behind another still
// takes joiners, green or not, since its checks run again when it catches up, and find reads none of its checks
// (PR 2272 G2 L2). Red on 973d6cb: the green stacked train was closed, and its unreadable checks made find throw.
for (const [kind, hide] of [['green', false], ['unreadable', true]]) {
  test(`a stacked train takes joiners when its checks are ${kind}, with main's checks running or done`, t => {
    const f = fixture(t);
    const { second, trains } = stackedTrains(f);
    const three = f.branch('pr-3', { 'd.txt': 'd\n' });
    for (const [label, main] of [['main running', running], ['main done', green]]) {
      const live = facts(f, `stacked-${kind}-${label.replace(' ', '-')}`, { ready: [[3, three]], trains, main });
      const value = read(live);
      const at = checkFacts.live(second.head, green);
      if (hide) at.workflow_runs[second.head] = [];
      for (const key of ['checks', 'workflow_runs', 'statuses']) value[key] = { ...value[key], ...at[key] };
      fs.writeFileSync(live, JSON.stringify(value));
      const found = find(f, live, `found-stacked-${kind}-${label.replace(' ', '-')}`);
      assert.deepEqual(found.manifest.join, { pr: 51, branch: 'toolkit-train/two', head: second.head }, label);
      assert.match(found.result.next[0], /^join #3 to train #51 .*it waits behind another train/, label);
    }
  });
}
