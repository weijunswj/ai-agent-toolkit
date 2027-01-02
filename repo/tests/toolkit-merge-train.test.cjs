'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { spawnSync } = require('node:child_process');
const train = require('../scripts/toolkit-merge-train.cjs');
const { ADDED, fixture, built, MEMBER_BODY } = require('./support/merge-train-fixture.cjs');
const checkFacts = require('./support/check-facts.cjs');

test('a clean train boards each member at its reviewed head, bumps once at the level of its changelog notes and verifies', t => {
  const f = fixture(t);
  const one = f.branch('pr-1', { 'b.txt': 'b\n' });
  const two = f.branch('pr-2', { 'c.txt': 'c\n' }, ADDED);
  const { result, out } = built(f, [f.member(1, one), f.member(2, two)]);
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.deepEqual(result.boarded, [1, 2]);
  assert.deepEqual(result.ejected, []);
  assert.equal(result.level, 'minor');
  assert.equal(result.stacked, false);
  assert.ok(result.bump, 'one bump commit');
  assert.equal(f.git('show', `${result.head}:VERSION`), '1.1.0');
  assert.equal(f.git('show', `${result.head}:BUMP-BASE`), f.main, 'the bump command gets main as its base');
  assert.equal(f.git('show', '-s', '--format=%P', `${result.head}~1`).split(' ')[1], two, 'member merged at its exact head');
  assert.match(f.git('log', '-1', '--format=%s', `${result.head}~1`), /^Merge train: board #2 at /);
  const cli = f.cli('verify', '--manifest', out, '--head', 'toolkit-train/one', '--main', 'main');
  assert.equal(cli.status, 0, cli.stdout + cli.stderr);
  assert.equal(JSON.parse(cli.stdout).ok, true);
  assert.equal(f.git('worktree', 'list').split('\n').length, 1, 'verify leaves no worktree behind');
});

test('verify lists files two or more members change and says which review the train needs', t => {
  const f = fixture(t);
  const one = f.branch('pr-1', { 'b.txt': 'b\n', 'shared.txt': 'from 1\n' });
  const two = f.branch('pr-2', { 'c.txt': 'c\n' });
  const apart = built(f, [f.member(1, one), f.member(2, two)]);
  const clear = train.run(['verify', '--manifest', apart.out, '--head', 'toolkit-train/one', '--main', 'main'], f.repo, f.opts);
  assert.equal(clear.ok, true, JSON.stringify(clear));
  assert.deepEqual(clear.overlap, []);
  assert.equal(clear.review, 'none: verify and green CI suffice');
  // Both members change the same file in places Git merges cleanly: the train still verifies, and
  // the shared file is named for a delta review.
  f.git('switch', '--quiet', 'main');
  f.write('a.txt', 'one\ntwo\nthree\nfour\nfive\nsix\n');
  f.git('commit', '--quiet', '-am', 'longer a.txt');
  const base = f.git('rev-parse', 'HEAD');
  const edit = (name, text) => {
    f.git('switch', '--quiet', '-c', name, base);
    f.write('a.txt', text);
    f.git('commit', '--quiet', '-am', `work on ${name}`);
    const head = f.git('rev-parse', 'HEAD');
    f.git('switch', '--quiet', 'main');
    return head;
  };
  const three = edit('pr-3', 'ONE\ntwo\nthree\nfour\nfive\nsix\n');
  const four = edit('pr-4', 'one\ntwo\nthree\nfour\nfive\nSIX\n');
  const shared = built(f, [f.member(3, three), f.member(4, four)]);
  assert.deepEqual(shared.result.boarded, [3, 4], JSON.stringify(shared.result));
  const flagged = train.run(['verify', '--manifest', shared.out, '--head', 'toolkit-train/one', '--main', 'main'], f.repo, f.opts);
  assert.equal(flagged.ok, true, JSON.stringify(flagged));
  assert.deepEqual(flagged.overlap, [{ file: 'a.txt', members: [3, 4] }]);
  assert.equal(flagged.review, 'delta review of the shared files');
});

// INT-TK1467-1 (2B, owner 11 Dec 2026): the train cap is 9. Red on 3d869fd: build refused a seventh member.
test('build caps a train at nine members and body carries every member\'s Pack changes lines', t => {
  const f = fixture(t);
  const heads = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map(pr => f.branch(`pr-${pr}`, { [`m${pr}.txt`]: `${pr}\n` }));
  assert.equal(train.MAX_MEMBERS, 9);
  assert.throws(
    () => train.run(['build', '--manifest', f.manifestFile({ members: heads.map((head, index) => f.member(index + 1, head)) }), '--branch', 'toolkit-train/full', '--main', 'main'], f.repo, f.opts),
    /a train holds at most 9 pull requests, carried ones included; this manifest lists 10: board the rest on the next train/,
  );
  assert.equal(f.git('branch', '--list', 'toolkit-train/full'), '', 'a refused train creates no branch');
  const text = train.body({ members: [
    f.member(1, heads[0], { pack_changes: ['merge-07: now refuses a moved head'] }),
    f.member(2, heads[1]),
    f.member(3, heads[2], { pack_changes: ['push-12: message wording'] }),
  ] }).split('\n');
  const at = text.indexOf('## Pack changes');
  assert.ok(at > 0, 'the train body has one Pack changes heading');
  assert.deepEqual(text.slice(at + 2, at + 4), ['merge-07: now refuses a moved head', 'push-12: message wording']);
  assert.equal(text.filter(line => line === '## Pack changes').length, 1);
  assert.throws(() => train.checkManifest({ members: [f.member(1, heads[0], { pack_changes: ['two\nlines'] })] }), /"pack_changes" must be/);
});

test('a member that conflicts is ejected, never hand-fixed, and the rest still land', t => {
  const f = fixture(t);
  const one = f.branch('pr-1', { 'a.txt': 'one\nTWO from 1\nthree\n' });
  const two = f.branch('pr-2', { 'a.txt': 'one\nTWO from 2\nthree\n' });
  const three = f.branch('pr-3', { 'd.txt': 'd\n' });
  const { result, out, boarded } = built(f, [f.member(1, one), f.member(2, two), f.member(3, three)]);
  assert.deepEqual(result.boarded, [1, 3]);
  assert.equal(result.ejected.length, 1);
  assert.equal(result.ejected[0].pr, 2);
  assert.match(result.ejected[0].reason, /conflicts with the train/);
  // The ejection is owed work: the build names the step, and the train body lists it.
  assert.equal(result.next.length, 1);
  assert.match(result.next[0], /^#2: land it on its own, or rejoin the next train once its review passes the head it boards at \(conflicts with the train/);
  assert.match(train.body(boarded), /^### Ejected$/m);
  assert.match(train.body(boarded), new RegExp(`^\\| #2 \\| \`${two}\` \\| conflicts with the train[^|]* \\| land it on its own, or rejoin the next train once its review passes the head it boards at \\|$`, 'm'));
  assert.deepEqual(boarded.members.map(member => member.pr), [1, 3]);
  assert.equal(f.git('status', '--porcelain'), '', 'the aborted merge leaves a clean tree');
  assert.equal(train.run(['verify', '--manifest', out, '--head', 'toolkit-train/one', '--main', 'main'], f.repo, f.opts).ok, true);
});

test('verify refuses a commit of its own, an unlisted merge, an edited merge, a hand-resolved merge and a wide bump', t => {
  const f = fixture(t);
  const one = f.branch('pr-1', { 'a.txt': 'one\nTWO from 1\nthree\n' });
  const two = f.branch('pr-2', { 'a.txt': 'one\nTWO from 2\nthree\n' });
  const stray = f.branch('stray', { 'e.txt': 'unreviewed\n' });
  const manifest = f.manifestFile({ members: [f.member(1, one), f.member(2, two)] });
  const verify = head => train.run(['verify', '--manifest', manifest, '--head', head, '--main', 'main'], f.repo, f.opts);
  const start = name => f.git('switch', '--quiet', '-C', name, f.main);

  start('smuggled');
  f.git('merge', '--no-ff', '--no-edit', one);
  f.write('extra.txt', 'sneaked in\n');
  f.git('add', '--all');
  f.git('commit', '--quiet', '-m', 'extra');
  f.git('merge', '--no-ff', '--no-edit', '-X', 'theirs', two);
  let result = verify('smuggled');
  assert.equal(result.ok, false);
  assert.ok(result.problems.some(problem => /a commit of its own inside the train/.test(problem)), result.problems.join('\n'));

  start('unlisted');
  f.git('merge', '--no-ff', '--no-edit', one);
  f.git('merge', '--no-ff', '--no-edit', stray);
  result = verify('unlisted');
  assert.ok(result.problems.some(problem => /neither a member's reviewed head nor main/.test(problem)), result.problems.join('\n'));
  assert.ok(result.problems.some(problem => /#2 at .* is not on the train/.test(problem)), result.problems.join('\n'));

  start('edited');
  f.git('merge', '--no-ff', '--no-commit', one);
  f.write('f.txt', 'edited inside the merge\n');
  f.git('add', '--all');
  f.git('commit', '--quiet', '--no-edit');
  result = verify('edited');
  assert.ok(result.problems.some(problem => /differs from Git's own clean merge/.test(problem)), result.problems.join('\n'));

  start('resolved');
  f.git('merge', '--no-ff', '--no-edit', one);
  spawnSync('git', ['merge', '--no-ff', '--no-edit', two], { cwd: f.repo });
  f.write('a.txt', 'one\nTWO resolved by hand\nthree\n');
  f.git('add', '--all');
  f.git('commit', '--quiet', '--no-edit');
  result = verify('resolved');
  assert.ok(result.problems.some(problem => /cannot make cleanly: a hand-resolved conflict/.test(problem)), result.problems.join('\n'));

  const solo = f.manifestFile({ members: [f.member(1, one)] }, 'solo.json');
  start('wide-bump');
  f.git('merge', '--no-ff', '--no-edit', one);
  f.write('VERSION', '1.0.1\n');
  f.write('BUMP-BASE', `${f.main}\n`);
  f.write('g.txt', 'not a bump\n');
  f.git('add', '--all');
  f.git('commit', '--quiet', '-m', 'bump plus extra');
  result = train.run(['verify', '--manifest', solo, '--head', 'wide-bump', '--main', 'main'], f.repo, f.opts);
  assert.ok(result.problems.some(problem => /differs from a fresh run of the bump command/.test(problem)), result.problems.join('\n'));
  assert.equal(f.git('worktree', 'list').split('\n').length, 1);
});

test('a train with no bump command takes no plain commit at all', t => {
  const f = fixture(t);
  const one = f.branch('pr-1', { 'b.txt': 'b\n' });
  const out = path.join(f.root, 'boarded.json');
  const result = train.run(['build', '--manifest', f.manifestFile({ members: [f.member(1, one)], bump_command: 'none' }), '--branch', 'toolkit-train/nb', '--main', 'main', '--live', f.noTrains, '--out', out], f.repo, f.opts);
  assert.equal(result.bump, null);
  assert.equal(f.git('show', `${result.head}:VERSION`), '1.0.0');
  assert.equal(train.run(['verify', '--manifest', out, '--head', result.head, '--main', 'main'], f.repo, f.opts).ok, true);
  // build leaves this checkout where it was; the late commit goes on the train itself.
  f.git('switch', '--quiet', 'toolkit-train/nb');
  f.write('h.txt', 'late\n');
  f.git('add', '--all');
  f.git('commit', '--quiet', '-m', 'late');
  const after = train.run(['verify', '--manifest', out, '--head', 'HEAD', '--main', 'main'], f.repo, f.opts);
  assert.ok(after.problems.some(problem => /no bump to make, so a plain commit is not allowed/.test(problem)), after.problems.join('\n'));
});

test('a train stacked on a running train combines early, takes no bump and cannot land', t => {
  const f = fixture(t);
  const one = f.branch('pr-1', { 'b.txt': 'b\n' });
  const two = f.branch('pr-2', { 'c.txt': 'c\n' });
  const first = built(f, [f.member(1, one)]);
  const out = path.join(f.root, 'next.json');
  const next = train.run(['build', '--manifest', f.manifestFile({ members: [f.member(2, two)] }, 'next-in.json'), '--branch', 'toolkit-train/two', '--main', 'main', '--onto', first.result.head, '--live', first.open, '--out', out], f.repo, f.opts);
  assert.equal(next.stacked, true);
  assert.equal(next.bump, null);
  const live = path.join(f.root, 'live.json');
  fs.writeFileSync(live, JSON.stringify({ default_branch: 'main', ...checkFacts.live(next.head, checkFacts.GREEN), merge_states: { 9: 'clean' }, 9: { state: 'OPEN', base: 'main', head: next.head, body: MEMBER_BODY }, 2: { state: 'OPEN', head: two, body: MEMBER_BODY } }));
  const landing = train.run(['land', '--manifest', out, '--pr', '9', '--head', next.head, '--main', 'main', '--live', live], f.repo, f.opts);
  assert.equal(landing.ok, false);
  assert.equal(landing.merge, null);
  // Judged from the train below (#1030 row 145), it is refused for being stacked, naming catchup, never a rebuild.
  assert.ok(landing.problems.includes('the train is stacked on train #50 and has no bump yet, so it cannot land: catch it up on main first (once train #50 lands, run catchup on this train\'s branch), then verify and land'), landing.problems.join('\n'));
  assert.ok(!landing.problems.some(problem => /rebuild/.test(problem)), landing.problems.join('\n'));
});

test('once the running train lands, catchup merges main into the stacked train, adds the bump and it lands', t => {
  const f = fixture(t);
  const one = f.branch('pr-1', { 'b.txt': 'b\n' });
  const two = f.branch('pr-2', { 'c.txt': 'c\n' }, ADDED);
  const first = built(f, [f.member(1, one)]);
  const out = path.join(f.root, 'next.json');
  const next = train.run(['build', '--manifest', f.manifestFile({ members: [f.member(2, two)] }, 'next-in.json'), '--branch', 'toolkit-train/two', '--main', 'main', '--onto', first.result.head, '--live', first.open, '--out', out], f.repo, f.opts);
  assert.equal(next.stacked, true);
  const manifest = JSON.parse(fs.readFileSync(out, 'utf8'));
  // Main moving under the stacked train refuses catch-up until the running train is in.
  f.git('switch', '--quiet', 'main');
  f.git('merge', '--quiet', '--no-ff', '--no-edit', first.result.head);
  const caught = train.catchup(f.repo, manifest, { main: 'main', out, branch: 'toolkit-train/two' });
  assert.equal(caught.ok, true, JSON.stringify(caught));
  assert.equal(JSON.parse(fs.readFileSync(out, 'utf8')).stacked, undefined, 'catchup drops the stacked mark');
  assert.equal(caught.level, 'minor');
  assert.ok(caught.bump, 'one bump commit after the catch-up merge');
  assert.equal(f.git('show', `${caught.head}:VERSION`), '1.1.0', 'the bump runs on top of the landed train');
  assert.equal(f.git('show', '-s', '--format=%P', `${caught.head}~1`).split(' ')[1], f.git('rev-parse', 'main'), 'main came in as one merge commit');
  assert.equal(f.git('status', '--porcelain'), '');
  assert.equal(f.git('rev-parse', 'toolkit-train/two'), caught.head, 'the train branch moved forward');
  assert.equal(f.git('rev-parse', '--abbrev-ref', 'HEAD'), 'main', 'the caller\'s checkout stays on its branch');
  const checked = train.run(['verify', '--manifest', out, '--head', 'toolkit-train/two', '--main', 'main'], f.repo, f.opts);
  assert.equal(checked.ok, true, JSON.stringify(checked));
  const live = path.join(f.root, 'live.json');
  fs.writeFileSync(live, JSON.stringify({ default_branch: 'main', ...checkFacts.live(caught.head, checkFacts.GREEN), merge_states: { 9: 'clean' }, 9: { state: 'OPEN', base: 'main', head: caught.head, body: MEMBER_BODY }, 2: { state: 'OPEN', head: two, body: MEMBER_BODY } }));
  const landing = train.run(['land', '--manifest', out, '--pr', '9', '--head', caught.head, '--main', 'main', '--live', live], f.repo, f.opts);
  assert.equal(landing.ok, true, JSON.stringify(landing));
  assert.throws(() => train.catchup(f.repo, manifest, { main: 'main', branch: 'toolkit-train/two' }), /main is already inside the train/);
  // A train that already carries its bump goes on from it (#1030 row 152): the old bump is reverted, main comes
  // in and one new bump ends the train.
  f.git('switch', '--quiet', 'main');
  f.write('e.txt', 'e\n');
  f.git('add', 'e.txt');
  f.git('commit', '--quiet', '-m', 'main moves again');
  const again = train.catchup(f.repo, manifest, { main: 'main', out, branch: 'toolkit-train/two' });
  assert.equal(again.ok, true, JSON.stringify(again));
  assert.deepEqual(again.reverts.map(revert => revert.of), [caught.head]);
  assert.equal(f.git('show', `${again.head}:VERSION`), '1.1.0', 'one bump against main, never two');
});

// The release level comes from the notes alone, so a member with none needs no bump, and a major release is
// the owner's choice at the build (--major), kept in the manifest for every later check.
test('a train with no changelog notes takes no bump commit, and build --major makes the one bump major', t => {
  const f = fixture(t);
  const one = f.branch('pr-1', { 'b.txt': 'b\n' }, null);
  const quiet = built(f, [f.member(1, one)]);
  assert.deepEqual([quiet.result.ok, quiet.result.level, quiet.result.bump], [true, 'none', null], JSON.stringify(quiet.result));
  assert.equal(train.run(['verify', '--manifest', quiet.out, '--head', quiet.result.head, '--main', 'main'], f.repo, f.opts).ok, true);
  const two = f.branch('pr-2', { 'c.txt': 'c\n' });
  const out = path.join(f.root, 'major.json');
  const major = train.run(['build', '--manifest', f.manifestFile({ members: [f.member(2, two)] }, 'major-in.json'), '--branch', 'toolkit-train/two', '--major', '--main', 'main', '--live', f.noTrains, '--out', out], f.repo, f.opts);
  assert.equal(major.level, 'major', JSON.stringify(major));
  assert.equal(f.git('show', `${major.head}:VERSION`), '2.0.0');
  const checked = train.run(['verify', '--manifest', out, '--head', major.head, '--main', 'main'], f.repo, f.opts);
  assert.deepEqual([checked.ok, checked.level], [true, 'major'], checked.problems.join('\n'));
});

test('a failed catch-up bump leaves the train at its pre-merge head, and verify refuses a train with no bump', t => {
  const f = fixture(t);
  const one = f.branch('pr-1', { 'b.txt': 'b\n' });
  const two = f.branch('pr-2', { 'c.txt': 'c\n' });
  const first = built(f, [f.member(1, one)]);
  const out = path.join(f.root, 'next.json');
  train.run(['build', '--manifest', f.manifestFile({ members: [f.member(2, two)] }, 'next-in.json'), '--branch', 'toolkit-train/two', '--main', 'main', '--onto', first.result.head, '--live', first.open, '--out', out], f.repo, f.opts);
  // A stacked train holds no bump, so verify refuses it until catchup adds one.
  const early = train.run(['verify', '--manifest', out, '--head', 'toolkit-train/two', '--main', first.result.head], f.repo, f.opts);
  assert.equal(early.ok, false);
  assert.ok(early.problems.some(problem => /the train has no bump commit/.test(problem)), early.problems.join('\n'));
  f.git('switch', '--quiet', 'main');
  f.git('merge', '--quiet', '--no-ff', '--no-edit', first.result.head);
  const before = f.git('rev-parse', 'toolkit-train/two');
  const broken = { ...JSON.parse(fs.readFileSync(out, 'utf8')), bump_command: 'node scripts/missing-bump.cjs {level}' };
  const caught = train.catchup(f.repo, broken, { main: 'main', branch: 'toolkit-train/two' });
  assert.equal(caught.ok, false);
  assert.match(caught.problems[0], /the bump command failed/);
  assert.equal(f.git('rev-parse', 'toolkit-train/two'), before, 'the branch does not move: the catch-up merge goes with the failed bump');
  assert.equal(f.git('status', '--porcelain'), '');
});

test('catchup refuses a main that clashes with the stacked train and leaves the tree clean', t => {
  const f = fixture(t);
  const one = f.branch('pr-1', { 'b.txt': 'b\n' });
  const two = f.branch('pr-2', { 'a.txt': 'one\nTWO from 2\nthree\n' });
  const first = built(f, [f.member(1, one)]);
  const out = path.join(f.root, 'next.json');
  train.run(['build', '--manifest', f.manifestFile({ members: [f.member(2, two)] }, 'next-in.json'), '--branch', 'toolkit-train/two', '--main', 'main', '--onto', first.result.head, '--live', first.open, '--out', out], f.repo, f.opts);
  f.git('switch', '--quiet', 'main');
  f.write('a.txt', 'one\nTWO on main\nthree\n');
  f.git('commit', '--quiet', '-am', 'clash on main');
  const before = f.git('rev-parse', 'toolkit-train/two');
  const caught = train.catchup(f.repo, JSON.parse(fs.readFileSync(out, 'utf8')), { main: 'main', branch: 'toolkit-train/two' });
  assert.equal(caught.ok, false);
  assert.match(caught.problems[0], /does not merge cleanly into the train: eject the clashing member/);
  assert.equal(f.git('rev-parse', 'toolkit-train/two'), before);
  assert.equal(f.git('status', '--porcelain'), '');
});

test('land checks live heads, main and RISKY owner OKs before it names the one merge', t => {
  const f = fixture(t);
  const one = f.branch('pr-1', { 'b.txt': 'b\n' });
  const two = f.branch('pr-2', { 'c.txt': 'c\n' });
  const { result, out } = built(f, [f.member(1, one), f.member(2, two, { tier: 'RISKY', owner_ok: 'owner typed merge 2' })]);
  const live = path.join(f.root, 'live.json');
  const facts = { default_branch: 'main', ...checkFacts.live(result.head, checkFacts.GREEN), merge_states: { 50: 'clean' }, 50: { state: 'OPEN', base: 'main', head: result.head, body: MEMBER_BODY }, 1: { state: 'OPEN', head: one, body: MEMBER_BODY }, 2: { state: 'OPEN', head: two, body: MEMBER_BODY } };
  fs.writeFileSync(live, JSON.stringify(facts));
  const ready = f.cli('land', '--manifest', out, '--pr', '50', '--head', result.head, '--main', 'main', '--live', live);
  assert.equal(ready.status, 0, ready.stdout);
  assert.deepEqual(JSON.parse(ready.stdout).merge, { repository: 'example/repo', pr: 50, head: result.head, method: 'merge commit', route: 'owner',
    route_reasons: ['task auto-merge is off here (no-switch-set)', "RISKY members wait for the owner's merge card: #2"] });
  // The 23 November miss: the owner was asked to click Merge on GitHub instead of getting the merge
  // guard's card. Route owner says plainly: the guard's card is the one ask, after the effects
  // (INT-TK421-1305); the agent asks first only where no guard is known to run.
  const installed = text => text.replace(/node "[^"]+\/repo\/scripts\/(toolkit-(?:landed-check|merge-retry)\.cjs)"/g, 'node "<installed>/repo/scripts/$1"');
  assert.equal(installed(JSON.parse(ready.stdout).merge_step), `the merge is gh pr merge 50 --merge --match-head-commit ${result.head} (alone, in this repository's folder). Where a merge guard is known to run, give its external effects, then run it yourself with no question of your own: the guard refuses it and asks the owner with its card (else the typed line it names). With no guard known to run, ask the owner "Merge PR 50?" with its external effects and run it yourself on their yes. Never tell the owner to click Merge on GitHub: only where the guard cannot record their answer, say why and ask them to merge it there at ${result.head.slice(0, 12)}. Once it has merged, start node "<installed>/repo/scripts/toolkit-landed-check.cjs" --pr 50 --wait 45 as one background wait (it reads main's push checks at the landed commit) and report a red main this turn, naming the failing jobs it names, before the next train or merge lands on it; if GitHub itself refuses the merge, save what it printed to a file and run node "<installed>/repo/scripts/toolkit-merge-retry.cjs" --pr 50 --head ${result.head} --refusal <file> as one background wait before telling the owner, then do what it says (never for a refusal by the merge hold or the app)`);
  const text = spawnSync(process.execPath, [path.join(__dirname, '..', 'scripts', 'toolkit-merge-train.cjs'), 'land', '--manifest', out, '--pr', '50', '--head', result.head, '--main', 'main', '--live', live], { cwd: f.repo, encoding: 'utf8', env: { ...process.env, HOME: path.join(f.root, 'home'), USERPROFILE: path.join(f.root, 'home') } });
  assert.ok(text.stdout.split('\n').includes(`Merge step: ${JSON.parse(ready.stdout).merge_step}`), text.stdout);

  fs.writeFileSync(live, JSON.stringify({ ...facts, 1: { state: 'OPEN', head: two, body: MEMBER_BODY } }));
  let refused = train.run(['land', '--manifest', out, '--pr', '50', '--head', result.head, '--main', 'main', '--live', live], f.repo, f.opts);
  assert.ok(refused.problems.some(problem => /#1 moved to .* after boarding/.test(problem)), refused.problems.join('\n'));

  const boarded = JSON.parse(fs.readFileSync(out, 'utf8'));
  delete boarded.members[1].owner_ok;
  const noOk = path.join(f.root, 'no-ok.json');
  fs.writeFileSync(noOk, JSON.stringify(boarded));
  fs.writeFileSync(live, JSON.stringify(facts));
  refused = train.run(['land', '--manifest', noOk, '--pr', '50', '--head', result.head, '--main', 'main', '--live', live], f.repo, f.opts);
  assert.deepEqual(refused.problems, ['#2 is RISKY and has no owner merge OK recorded']);
  // The exact next step: the merge card for this train and head, what to record, and the command again. The
  // merge is never named before the OK.
  const card = `{"questions":[{"question":"Merge example/repo#50 at ${result.head.slice(0, 7)}?"`;
  assert.equal(refused.next.length, 1);
  assert.ok(refused.next[0].startsWith("give the owner this train's external effects, naming RISKY #2, and show them Toolkit's merge card once"), refused.next[0]);
  assert.ok(refused.next[0].includes(card), refused.next[0]);
  assert.ok(refused.next[0].includes(`type "merge 50 at ${result.head}"`), refused.next[0]);
  assert.ok(refused.next[0].includes(`set "owner_ok" on #2 in ${noOk} to a link to that answer, then run node "`), refused.next[0]);
  assert.ok(refused.next[0].endsWith(`land --manifest "${noOk.replace(/\\/g, '/')}" --pr 50 --head ${result.head}`), refused.next[0]);
  assert.doesNotMatch(refused.next[0], /gh pr merge/);
  assert.ok(train.render(refused).includes(`\nNext:\n- ${refused.next[0]}\n`), 'the plain output prints it');
  // With another problem open, that comes first: an OK is for one head only.
  fs.writeFileSync(live, JSON.stringify({ ...facts, 1: { state: 'OPEN', head: two, body: MEMBER_BODY } }));
  refused = train.run(['land', '--manifest', noOk, '--pr', '50', '--head', result.head, '--main', 'main', '--live', live], f.repo, f.opts);
  assert.match(refused.next[0], /^clear the other problems first, since an OK is for one head only; then give the owner/);

  f.git('switch', '--quiet', 'main');
  f.write('main-moved.txt', 'later\n');
  f.git('add', '--all');
  f.git('commit', '--quiet', '-m', 'main moves');
  const cli = f.cli('land', '--manifest', out, '--pr', '50', '--head', result.head, '--main', 'main', '--live', live);
  assert.equal(cli.status, 1);
  assert.ok(JSON.parse(cli.stdout).problems.some(problem => /main moved since the train was built/.test(problem)));
});

test('body lists every member, the strictest UAT line and every closing line', t => {
  const f = fixture(t);
  const manifest = train.checkManifest({ members: [
    f.member(1, '1'.repeat(40)),
    f.member(2, '2'.repeat(40), { tier: 'RISKY', uat: 'UAT: OWNER_TEST_NEEDED (try it)', agent_uat: 'Agent UAT: PASSED (fresh chat on the branch)', links: ['Closes #7'] }),
  ] });
  const text = train.body(manifest);
  assert.match(text, /^\| #1 \| `1{40}` \| NORMAL \| G2 PASS report for 1 \|$/m);
  assert.match(text, /^Tier: RISKY$/m);
  assert.match(text, /^UAT: OWNER_TEST_NEEDED \(each member's own test after the merge: #2\)$/m);
  assert.equal(text.match(/^UAT: /gm).length, 1);
  // The body check's agent UAT rule holds for a train with an owner-test member, and only there: the
  // line names each such member with its own evidence (it once said PASSED with none read).
  assert.match(text, /^Agent UAT: PASSED \(#2: fresh chat on the branch\)$/m);
  assert.deepEqual(require('../scripts/toolkit-pr-body.cjs').lineProblems(text, {}), []);
  assert.match(text, /^Refs #101 \(member #1, UAT: NOT_REQUIRED\)$/m, 'each link line names its member and that member\'s own UAT state');
  assert.doesNotMatch(text, /^(Closes|Fixes|Resolves) /m, 'no closing line on a train that waits on an owner test');
  assert.match(text, /^Refs #7 \(member #2, UAT: OWNER_TEST_NEEDED; closed by #2's own closing line when the train lands\)$/m);
  assert.doesNotMatch(text, /Generated with|Co-Authored-By/);
  assert.doesNotMatch(text, /Ejected/, 'no section when nothing was ejected');
  const quiet = train.body(train.checkManifest({ members: [f.member(3, '3'.repeat(40), { uat: 'UAT: PASSED (owner OK)' })] }));
  assert.match(quiet, /^UAT: NOT_REQUIRED \(no member needs an owner test: #3\)$/m);
  assert.doesNotMatch(quiet, /^Agent UAT:/m);
  const closing = train.body(train.checkManifest({ members: [f.member(4, '4'.repeat(40), { links: ['Closes #8'] })] }));
  assert.match(closing, /^Closes #8 \(member #4, UAT: NOT_REQUIRED\)$/m, 'a train with no owner test keeps its closing lines');
  const { closingReferences } = require('../../skills/github-program-reconciler/scripts/issue-closure.cjs');
  assert.deepEqual(closingReferences(closing, 'o/r').map(ref => ref.number), [8], 'the annotation keeps the closing line readable');
  const { uatVerdict } = require('../scripts/toolkit-auto-merge-eligible.cjs');
  assert.equal(uatVerdict(text).state, 'OWNER_TEST_NEEDED', 'member UAT notes never read as a second UAT line');
  const { mergeTrainMembers } = require('../../skills/github-program-reconciler/scripts/issue-closure.cjs');
  assert.deepEqual(mergeTrainMembers(text), [1, 2], 'the body is recognised as a merge train carrying its members');
});

// PR 1935 G2 M2: the closing check reads the train PR's own texts, so a train carrying a task's last-row
// member (its own body: `Closes #2` with `Rows: 2`) once wrote the Closes line without the Rows line and
// was refused (the issue-closure CI job and the merge hold) while the member alone passed. The train now
// carries each member's Rows lines, one `Rows #<task>:` line per task, so both read the same. Red on
// dcca663: no Rows line, the train refused.
test('a train carrying a task\'s last-row member carries its Rows line, so the closing check reads the train as the member', t => {
  const f = fixture(t);
  const { IssueClosureGuard } = require('../../skills/github-program-reconciler/scripts/issue-closure.cjs');
  const { closureRows } = require('../../skills/github-program-reconciler/scripts/programme-rows.cjs');
  const page = '## WHY\n\nText.\n\n## DONE WHEN\n\n- [x] the first row\n- [ ] the second row\n- [ ] the third row\n';
  const issues = { 2: page, 9: '' };
  const guard = () => new IssueClosureGuard({ repository: 'example-owner/example-repo', rows: closureRows, transport: { request(method, apiPath) {
    const match = /^repos\/example-owner\/example-repo\/issues\/(\d+)(\/sub_issues\?per_page=100&page=1)?$/.exec(apiPath);
    if (!match || !(match[1] in issues)) return { status: 404, json: { message: 'Not Found' } };
    return { status: 200, json: match[2] ? [] : { number: Number(match[1]), state: 'open', body: issues[match[1]], sub_issues_summary: { total: 0 } } };
  } } });
  const check = (title, body) => guard().checkTexts([title, body], undefined, { sources: ['title', 'body'] });
  assert.equal(check('Last slice', 'Last slice.\n\nUAT: NOT_REQUIRED (internal)\n\nBump: patch\n\nRows: 2, 3\n\nCloses #2\n').status, 'allowed', 'the member alone');
  const members = [f.member(50, '5'.repeat(40), { links: ['Closes #2'], rows: ['Rows #2: 3'] }), f.member(51, '6'.repeat(40), { links: ['Refs #9', 'Refs #2'], rows: ['Rows #2: 2', 'Rows #9: none'] })];
  const text = train.body(train.checkManifest({ members }));
  assert.match(text, /^Rows #2: 2, 3$/m, 'one Rows line per task, every member\'s rows for it in row order');
  assert.match(text, /^Rows #9: none$/m);
  assert.equal(text.match(/^Rows /gm).length, 2);
  assert.equal(check('Merge train: #50, #51', text).status, 'allowed', 'the train carrying it');
  // A row no member settles still refuses the train, as it refuses a member.
  const short = train.body(train.checkManifest({ members: [members[0]] }));
  assert.match(check('Merge train: #50', short).reason, /keeps unticked DONE WHEN row 2 that this PR's Rows line does not settle/);
  // A member's part keeps a row open; another member's whole row settles it.
  const parts = train.body(train.checkManifest({ members: [f.member(52, '7'.repeat(40), { links: ['Closes #2'], rows: ['Rows #2: 2 (part), 3'] }), f.member(53, '8'.repeat(40), { links: ['Refs #2'], rows: ['Rows #2: 2'] })] }));
  assert.match(parts, /^Rows #2: 2, 3$/m);
  // A row one member builds and a later one takes back cannot be told apart in one line: the train writes
  // nothing for that task, so a closing word on it is refused and the members land on their own.
  const undo = train.body(train.checkManifest({ members: [f.member(54, '9'.repeat(40), { links: ['Closes #2'], rows: ['Rows #2: 2, 3'] }), f.member(55, 'a'.repeat(40), { links: ['Refs #2'], rows: ['Rows #2: 2 (undo)'] })] }));
  assert.doesNotMatch(undo, /^Rows #2:/m);
  assert.equal(check('Merge train: #54, #55', undo).status, 'refused');
  // The manifest takes only readable `Rows #<task>:` lines for a task the member links.
  for (const rows of [['Rows: 2'], ['Rows #3: 2'], ['Rows #2: two'], ['Rows #2: 2\nRows #2: 3'], 'Rows #2: 2', ['Rows #2: 2', 'Rows #2: 3']]) {
    assert.throws(() => train.checkManifest({ members: [f.member(56, 'b'.repeat(40), { links: ['Closes #2'], rows })] }), /"rows"/, JSON.stringify(rows));
  }
});

// The closure guard, the sweep, the finder and the programme's train review all read members with the
// shared reader; a PR listed only under "### Ejected" never boarded and is never read as a member.
test('the shared train reader reads only the member table, never the "### Ejected" rows the body writes', t => {
  const f = fixture(t);
  const text = train.body(train.checkManifest({ members: [f.member(1, '1'.repeat(40)), f.member(2, '2'.repeat(40))],
    ejected: [{ pr: 3, head: '3'.repeat(40), reason: 'conflicts with the train' }, { pr: 4, head: '4'.repeat(40), reason: 'already on the train base' }] }));
  assert.match(text, /^### Ejected$[\s\S]*^\| #3 \| `3{40}` \|[\s\S]*^\| #4 \| `4{40}` \|/m, 'the body lists both under its Ejected table');
  const { mergeTrainRows, mergeTrainMembers } = require('../../skills/github-program-reconciler/scripts/issue-closure.cjs');
  assert.deepEqual(mergeTrainRows(text), [{ pr: 1, head: '1'.repeat(40) }, { pr: 2, head: '2'.repeat(40) }]);
  assert.deepEqual(mergeTrainMembers(text), [1, 2]);
  assert.deepEqual(mergeTrainMembers(text.replace(/^### Ejected$/m, '### Ejected  ')), [1, 2], 'trailing spaces on the heading change nothing');
  // Only the page's own words make a train, or a member of one.
  const shown = (body, members, what) => assert.deepEqual(mergeTrainMembers(body), members, what); const lone = `| #9 | \`${'9'.repeat(40)}\` | a |`;
  for (const [what, hide] of [['a comment', `<!--\n${text}\n-->`], ['a code block', `~~~~\n${text}\n~~~~`], ['a comment with no end', `<!-- a\n\n${text}`], ['a quote', text.replace(/^/gm, '> ')], ['the value of a tag', `<div title='\n${text.trim().replaceAll("'", '').replace(/\n\n+/g, '\n')}\n'>\n\n</div>`]]) {
    shown(hide, null, what); shown(`${hide}\n\n${text}`, what.endsWith('no end') ? null : [1, 2], `${what}, and the train itself behind it`);
  }
  for (const [what, hide] of [['a comment', `<!--\n${lone}\n-->`], ['a code block', `\`\`\`\n${lone}\n\`\`\``], ['a line with no table', lone]]) shown(text.replace(/^### Ejected$/m, () => `${hide}\n\n### Ejected`), [1, 2], `a row in ${what}`);
  shown(text.replace(/^### Ejected$/m, '<!--\n### Ejected\n-->\n\n### Ejected'), [1, 2], 'the heading in a comment too'); shown(text.replace(/^(\| #1 .*)$/m, '$1 <!-- a note -->'), [1, 2], 'a note behind a row');
  shown(text.replaceAll('\n', '\r\n'), [1, 2], 'line ends of Windows');
});

test('body keeps each member\'s Pack changes lines readable by the hook pack check', t => {
  const f = fixture(t);
  const manifest = train.checkManifest({ members: [
    f.member(1, '1'.repeat(40)),
    f.member(2, '2'.repeat(40), { pack_changes: ['CLOSURE.cloud-merge-clean: the merge hold now allows a clean cloud merge', '- `CLOSURE.cloud-merge-unknown` - unknown now holds'] }),
  ] });
  const text = train.body(manifest);
  const { explainedRows } = require('../scripts/toolkit-hook-pack.cjs');
  assert.deepEqual([...explainedRows(text).keys()].sort(), ['CLOSURE.cloud-merge-clean', 'CLOSURE.cloud-merge-unknown']);
  assert.equal(text.match(/^## Pack changes$/gm).length, 1);
  assert.doesNotMatch(train.body(train.checkManifest({ members: [f.member(3, '3'.repeat(40))] })), /Pack changes/, 'no section when no member changed a row');
  for (const bad of ['A1: two\nlines', '', 7]) {
    assert.throws(() => train.checkManifest({ members: [f.member(4, '4'.repeat(40), { pack_changes: [bad] })] }), /"pack_changes"/);
  }
});

test('split halves a red train for a bisect, and a train of one names its culprit', t => {
  const f = fixture(t);
  const members = [1, 2, 3].map(pr => f.member(pr, String(pr).repeat(40)));
  const prefix = path.join(f.root, 'half');
  const result = train.split(train.checkManifest({ members }), prefix);
  assert.deepEqual(result.halves.map(half => half.members), [[1, 2], [3]]);
  assert.deepEqual(JSON.parse(fs.readFileSync(`${prefix}-b.json`, 'utf8')).members.map(member => member.pr), [3]);
  assert.throws(() => train.split(train.checkManifest({ members: [members[0]] }), prefix), /cannot split; that member is the culprit/);
});

test('the manifest refuses short heads, duplicates, a missing review, a bad UAT line and a bad closing line', t => {
  const f = fixture(t);
  const good = f.member(1, 'a'.repeat(40));
  const cases = [
    [{ members: [] }, /non-empty "members"/],
    [{ members: [{ ...good, head: 'abc1234' }] }, /full 40-character SHA/],
    [{ members: [good, { ...good, head: 'b'.repeat(40) }] }, /listed twice/],
    [{ members: [{ ...good, g2: '' }] }, /"g2" must name its review PASS/],
    [{ members: [{ ...good, tier: 'HUGE' }] }, /"tier" must be/],
    [{ members: [{ ...good, uat: 'UAT: MAYBE' }] }, /"uat" must be its one UAT: line/],
    [{ members: [{ ...good, links: ['Closes everything'] }] }, /"links" lines/],
    [{ members: [good], repository: 'not a repo' }, /owner\/name/],
  ];
  for (const [value, pattern] of cases) assert.throws(() => train.checkManifest(value), pattern);
  const cli = f.cli('verify', '--manifest', path.join(f.root, 'missing.json'), '--head', 'main');
  assert.equal(cli.status, 2);
  assert.match(JSON.parse(cli.stdout).error, /not readable JSON/);
  const ref = f.cli('build', '--manifest', f.manifestFile({ members: [good] }), '--branch', '../escape');
  assert.equal(ref.status, 2);
  assert.match(JSON.parse(ref.stdout).error, /not a plain ref/);
});

test('a failed bump stops the build with a clean tree and names the cause', t => {
  const f = fixture(t);
  const one = f.branch('pr-1', { 'b.txt': 'b\n' });
  const out = path.join(f.root, 'boarded.json');
  const result = train.run(['build', '--manifest', f.manifestFile({ members: [f.member(1, one)], bump_command: 'node scripts/missing-bump.cjs {level}' }), '--branch', 'toolkit-train/fail', '--main', 'main', '--live', f.noTrains, '--out', out], f.repo, f.opts);
  assert.equal(result.ok, false);
  assert.equal(result.bump, null);
  assert.match(result.problems[0], /the bump command failed: .*must hold main's version before it boards/s);
  assert.equal(f.git('status', '--porcelain'), '');
});

test('the controller, the changelog guide and the repo map describe the train the script runs', () => {
  const root = path.join(__dirname, '..', '..');
  const read = rel => fs.readFileSync(path.join(root, rel), 'utf8');
  const finish = read('repo/controller/evidence-and-finish.md');
  // The owner's landing rule (INT-TK421-1443, -1444, -1446 answer A), as find runs it (landing-route.cjs).
  assert.match(finish, /\*\*Merge trains:\*\* ready means G2 PASS at an exact head and green CI\. If main can merge, merge; if not, make or board a train; if a train fails, split \(`find` decides: run it before any landing; the merge hold and the version bump refuse a lone one it would train\)\./);
  assert.match(finish, /Main free: one ready PR merges alone; two or more land as one train unasked \(`build`\)\./);
  assert.match(finish, /Main busy \(checks running\): a ready PR starts a train and later ready PRs board it \(`join`\); a lone landing in CI holds ready PRs until it merges\./);
  assert.match(finish, /When main frees: `catchup` \(merge main, bump once\), .*; the next ready PR starts the next train\./);
  assert.match(finish, /Never hand-fix a train: a boarding that turns CI red or conflicts, a moved head or a failed bump is unboarded \(`eject` after `join`, else `split`\), the train closes to joiners, and the PR boards a later train once fixed and re-reviewed/);
  // The old boarding wording (ready PRs board a train stacked on the landing) is gone.
  assert.doesNotMatch(finish, /ready PRs board the open train stacked on it/);
  assert.match(finish, /Each member that asks the owner \(gate rules, Task auto-merge\) needs that OK; the train's tier and UAT line are its strictest member's/);
  const guide = read('repo/docs/changelog.d/README.md');
  for (const command of ['build', 'verify', 'body', 'land', 'eject', 'close-replaced']) assert.match(guide, new RegExp(`toolkit-merge-train\\.cjs ${command} --manifest`));
  assert.match(guide, /\*\*Eject after boarding:\*\* .*It never rewrites the branch/);
  assert.match(guide, /\*\*Batches:\*\* several merge-ready pull requests land as one merge train that bumps once/);
  assert.match(guide, /With no train open while a lone landing is still in CI .*`find` writes nothing: the ready pull requests start the next train once it merges.*A train whose boarding failed takes no more joiners and lands with the rest; .*`join` \(a dropped conflicting joiner\) and `eject` record the failure on this computer at once.*The rule lives in one place, `skills\/github-program-reconciler\/scripts\/landing-route\.cjs`\./);
  assert.match(guide, /`find --pr <n,n,\.\.\.>` judges only the named pull requests \(the owner-approved members\)/);
  // Stacking is the script's default, and land lists what is owed after the merge.
  assert.match(guide, /A build on main reads the open train pull requests first .* and refuses while one is open, .*`--separate "<reason>"` builds beside it on purpose/);
  assert.match(guide, /A ready `land` also lists what is owed once the merge is in: the closing story on the train and each member, each owner-test member's agent UAT start with its tasks .* or "agent UAT: none owed", the sessions to archive/);
  assert.match(read('repo/ARCHITECTURE.md'), /`repo\/scripts\/toolkit-merge-train\.cjs` \(`find` via `toolkit-merge-train-finder\.cjs`, `build`, `catchup`, `verify`, `body`, `split`, `land`, `eject`, `close-replaced`; never merges/);
  // Every controller type learns the train is its own default: CONTROLLER.md routes the merge step
  // to the page that holds it, the Projects skill puts it ahead of the one-PR bump route, and the
  // hourly nudge flags ready PRs that should ride together.
  // A train lane is mechanical: no G0 or G1, the small tier, no conflict fixes, and no G2 of its
  // own unless verify lists files two or more members change.
  const roles = read('repo/controller/roles-and-routes.md');
  assert.match(roles, /\*\*Merge-train lanes:\*\* running a train \(`toolkit-merge-train\.cjs` build, catchup, verify, body, land, eject\) is mechanical: no G0 or G1, the small tier at medium effort/);
  assert.match(roles, /The lane never resolves a conflict or edits code; it ejects the member, whose builder fixes it\./);
  assert.match(roles, /The train needs no G2 of its own once `verify` passes and CI is green; only files `verify` lists under `overlap` \(two or more members change them\) get a short delta review\./);
  // The cap counts the pull requests the members carry, as build and join count them.
  assert.match(roles, new RegExp(`A train lands at most ${train.MAX_MEMBERS} pull requests, the ones its members carry included \\(\`build\` and \`join\` refuse more\\); later ready PRs board the next\\.`));
  assert.match(roles, /later ready PRs board the next\. A member that fails CI after joining, or fails its delta review, is ejected at once \(a fresh train's first red run splits it\) and the rest carry on: once the train is pushed, `eject` adds revert commits on the same branch and PR, never a rebuild or force-push\./);
  assert.match(roles, /Never edit a train or member PR body while its CI runs; queue the edit until CI ends\./);
  assert.match(roles, /`land` route `auto` \(task auto-merge on, clean scope and UAT line, no member that asks the owner\) merges with no ask, then posts the notice; `owner`: \[`land`'s merge step\]\(\.\.\/docs\/changelog\.d\/README\.md#merge-trains\), never a GitHub click\. The train's merge ask goes up where `land` and the merge run, never relayed/);
  assert.match(guide, /so the merging agent merges with no ask and posts the notice after \(gate rules, task auto-merge\)\./);
  // One home for the owner-route merge step: the changelog guide's Land bullet, linked from the roles page.
  assert.match(guide, /for `owner`, where a merge guard is known to run, run the named merge command \(a merge commit at the exact head\) yourself after giving its external effects, with no question of your own: the guard refuses it and asks the owner with its card \(else the typed line it names\)\. With task auto-merge on, the guard still asks for a train that holds something that asks the owner \(gate rules, task auto-merge\)\. Where none is known to run, ask the owner "Merge PR N\?" with the external effects and run the command on their yes\. Never tell the owner to click Merge on GitHub/);
  assert.match(roles, /Trains run only while governance is ENABLED and `task_prs\.merge_train` is not `off`; otherwise `build`, `catchup` and `land` refuse and each ready PR merges alone\./);
  assert.match(read('repo/contracts/claude-projects/web-controller-projects/reference/cloud-hook-parity.md'), /A merge train's merge thread is the train thread: it posts the card for the train PR at its head and runs `land` and the merge itself[\s\S]*Fallback: the owner types `merge PR N at <full SHA> as a merge commit` in the train thread\./);
  assert.match(roles, /At boarding, copy each member's `Pack changes` lines into its manifest entry \(`pack_changes`\)/);
  assert.match(roles, /A stacked train's PR targets the running train's branch \(main's version check would call its fragments unfolded\) until that train lands, then main, before `catchup`\./);
  assert.match(read('repo/docs/changelog.d/README.md'), /Open its pull request against the running train's branch, not main/);
  assert.match(read('repo/CONTROLLER.md'), /\[Roles and routes\]\(controller\/roles-and-routes\.md\) `[0-9a-f]{12}`: before resolving a route or launching, relaying or reviewing a gate, helper or merge-train lane\./);
  assert.match(read('skills/agent-cost-control/SKILL.md'), /\*\*A batch-merge lane is on the ladder\.\*\* Building, verifying and landing a batch merge is mechanical and needs no planning or build session: step 1 \(small, medium\)\. It never resolves a conflict or edits code/);
  assert.match(read('repo/CONTROLLER.md'), /\[Evidence, progress and finish\]\(controller\/evidence-and-finish\.md\) `[0-9a-f]{12}`: before merging,/);
  assert.match(read('repo/contracts/claude-projects/web-controller-projects/SKILL.md'), /Toolkit PRs hold main's version\. Ready PRs ride rolling merge trains unasked \(cheap, no gates: `CONTROLLER\.md`\); only one `find` says merges alone: the merge thread, before the check and any card, merges `main` in/);
  assert.match(read('repo/contracts/claude-projects/web-controller-projects/tasks/hourly-nudge.md'), /Flag `train due: <PR numbers>` when two or more PRs each have green CI and a G2 PASS at their current head, carry no bump of their own and no merge train holds them/);
});

test('build refuses a branch checked out in another worktree and changes nothing', t => {
  const f = fixture(t);
  const one = f.branch('pr-1', { 'b.txt': 'b\n' });
  const other = path.join(f.root, 'other');
  f.git('worktree', 'add', '--quiet', '-b', 'toolkit-train/busy', other, f.main);
  f.git('switch', '--quiet', '--detach', f.main);
  const before = f.git('rev-parse', 'toolkit-train/busy');
  assert.throws(
    () => train.run(['build', '--manifest', f.manifestFile({ members: [f.member(1, one)] }), '--branch', 'toolkit-train/busy', '--main', 'main'], f.repo, f.opts),
    /toolkit-train\/busy is checked out in another worktree/,
  );
  assert.equal(f.git('rev-parse', 'toolkit-train/busy'), before);
  assert.equal(f.git('rev-parse', 'HEAD'), f.main);
  assert.equal(spawnSync('git', ['status', '--porcelain'], { cwd: other, encoding: 'utf8' }).stdout, '');
  const own = train.run(['build', '--manifest', f.manifestFile({ members: [f.member(1, one)] }), '--branch', 'toolkit-train/free', '--main', 'main', '--live', f.noTrains], f.repo, f.opts);
  assert.equal(own.ok, true, 'a branch no other worktree holds still builds');
});
