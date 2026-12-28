'use strict';

// Merge train recovery steps and the two fail-open shapes PR 1821's second review found (task #1030
// rows M2, M3, M4 and L8), plus the landed check named after each landing (row 3):
// - M2: the step printed for a pull request inside an open train's member boards it (find for it alone,
//   then a rebuild of that train with its entry), where `find --pr <members>,<it>` looped back to join;
//   and a stacked build never tells a pull request the train below does not list that it lands with it;
// - M3: land judges a row the train ejected before it boarded by its live head, so one moved inside a
//   member cannot land uncounted;
// - M4: a pull request built on an ejected head boards only while main holds that change, not once a
//   restore commit merely exists on main (main may have reverted it again);
// - L8: join's refusal for a joiner inside a member ejected after boarding says to rebuild without it.
// PR 1858's first review (G2 r1): M1, each printed rebuild writes its manifest back (--out), so the
// tests run the command parsed from the printed text; L3, the landed check is started once, by the
// merge step; L4, join judges a row ejected before boarding by its live head, as land does.
// PR 1858's second review (G2 r2): M3, a rebuild of an open train goes on a new branch that replaces
// its pull request (a pushed train branch only moves forward, and a force push is refused); L6, join's
// stowaway step says to join again; L7, that rebuild keeps the reason a train was built beside another.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const test = require('node:test');
const train = require('../scripts/toolkit-merge-train.cjs');
const steps = require('../scripts/toolkit-merge-train-steps.cjs');
const { quotedWord } = require('../scripts/toolkit-printed-path.cjs');
const checkFacts = require('./support/check-facts.cjs');
const { fixture, built, MEMBER_BODY, routeFacts } = require('./support/merge-train-fixture.cjs');
const { buildTrain, commitOn, onMain, openPulls, read, run } = require('./support/merge-train-carried.cjs');
const TRAIN = new (require('../scripts/toolkit-landing-commands.cjs').LandingCommands)().script('toolkit-merge-train.cjs');

const G1_STAMP = 'Route: host-verified opus-5.6/high pin=owner-claude/BUILDER';
const G2_STAMP = 'Route: host-verified opus-5.6/xhigh pin=owner-claude/opus';
const RUNNING = [{ id: 9, name: 'validate', status: 'in_progress', conclusion: null }];

// find's --live facts: `ready` pull requests ([number, head]) with a G2 PASS and green checks, and open
// train pull requests ({ pr, branch, head, members: [[pr, head]] }); main's checks `main`.
function findFacts(f, { ready, trains, main }) {
  const pulls = ready.map(([number, head]) => ({ number, draft: false, user: { login: 'example-builder' }, base: { ref: 'main' }, head: { sha: head, ref: `pr-${number}`, repo: { full_name: 'example/repo' } }, body: `Change ${number}.\n\n${G1_STAMP}\nBump: patch\nUAT: NOT_REQUIRED (internal)\n\nRefs #${number + 100}` }));
  for (const entry of trains) {
    const table = entry.members.map(([pr, sha]) => `| #${pr} | \`${sha}\` | NORMAL | patch | x |`).join('\n');
    pulls.push({ number: entry.pr, draft: false, user: { login: 'example-builder' }, base: { ref: 'main' }, head: { ref: entry.branch, sha: entry.head, repo: { full_name: 'example/repo' } }, body: `## Merge train\n\n| Member | Reviewed head | Tier | Bump | Review |\n|---|---|---|---|---|\n${table}\n` });
  }
  const file = path.join(f.root, 'find-facts.json');
  fs.writeFileSync(file, JSON.stringify({
    default_branch: 'main', viewer: 'example-builder', pulls, ...checkFacts.live(null, main),
    comments: Object.fromEntries(ready.map(([number, head]) => [number, [{ body: `Toolkit-G2: PASS ${head} tier=NORMAL\n${G2_STAMP}\nLows: 0\nMediums: 0`, user: { login: 'example-builder' }, author_association: 'OWNER', created_at: '2026-12-07T00:01:00Z' }]])),
    ...checkFacts.liveAll(ready.map(([, head]) => [head, checkFacts.GREEN])),
    files: Object.fromEntries(ready.map(([number]) => [number, [`f${number}.txt`]])),
  }));
  return file;
}

// The `build --manifest ... --branch ... --out ...` command a printed step names, as argv, so a test
// follows the step exactly as printed.
function printedBuild(text) {
  const match = /node "[^"]+\/repo\/scripts\/toolkit-merge-train\.cjs" (build --manifest [^);]+?)(?:\)|;)/.exec(text);
  assert.ok(match, text);
  return match[1].split(' ').map(word => word.replace(/^"(.*)"$/, '$1'));
}

// The rebuild of open train #pr on `branch`'s next branch, as a printed step names it.
const rebuildOn = (manifest, branch, pr) => `node "${TRAIN}" build --manifest ${quotedWord(manifest)} --branch ${branch} --replaces ${pr} --out ${quotedWord(manifest)}`;
const boardStep = (n, manifest, branch, pr) => `run find for it alone (node "${TRAIN}" find --pr ${n} --out <file>), add the member entry it writes for #${n} to the members in ${manifest}, then rebuild the train with it on a new branch (${rebuildOn(manifest, branch, pr)}), where it boards as carried, and follow build's steps to open that train's pull request and close #${pr}`;
// An open train pull request in find's --live format.
const trainPullOf = (number, branch, head, manifest, base = 'main') => ({ number, draft: false, user: { login: 'example-builder', type: 'User' }, base: { ref: base }, head: { sha: head, ref: branch, repo: { full_name: 'example/repo' } }, body: train.body(train.checkManifest(manifest)) });

test('M2: join\'s refusal for a joiner inside an earlier member prints the step that boards it, and following it carries it', t => {
  const f = fixture(t);
  const j = commitOn(f, 'pr-7', f.main, { 'j.txt': 'j\n' });
  const m = commitOn(f, 'pr-2', j, { 'm.txt': 'm\n' });
  const first = buildTrain(f, [f.member(2, m)]);
  assert.equal(first.result.ok, true, JSON.stringify(first.result));
  const add = f.manifestFile({ join: { pr: 50, branch: 'toolkit-train/one', head: first.result.head }, members: [f.member(7, j)] }, 'add.json');
  const joined = run(f, 'join', '--manifest', first.out, '--add', add, '--main', 'main', '--live', openPulls(f, 'open', [[7, j], [2, m]]));
  assert.equal(joined.ok, false);
  assert.deepEqual(joined.problems, ['nothing joined', `#7 is inside #2, which boarded before this join, so it cannot join this train. To board it, ${boardStep(7, first.out, 'toolkit-train/one-r2', 50)}`]);
  const rebuildArgs = printedBuild(joined.problems[1]);
  // The step works: find for #7 alone writes its entry (main's find --pr 2,7 skipped #2 as already on
  // an open train and sent #7 to join again, which refused it again).
  const out = path.join(f.root, 'found.json');
  const found = run(f, 'find', '--out', out, '--pr', '7', '--live', findFacts(f, { ready: [[2, m], [7, j]], trains: [{ pr: 50, branch: 'toolkit-train/one', head: first.result.head, members: [[2, m]] }], main: RUNNING }));
  assert.equal(found.written, true, JSON.stringify(found));
  const entry = read(out).members.find(member => member.pr === 7);
  fs.writeFileSync(first.out, JSON.stringify({ ...read(first.out), members: [...read(first.out).members, entry] }));
  const trainPull = { number: 50, draft: false, user: { login: 'example-builder' }, base: { ref: 'main' }, head: { sha: first.result.head, ref: 'toolkit-train/one', repo: { full_name: 'example/repo' } }, body: train.body(train.checkManifest(read(first.out))) };
  const rebuild = path.join(f.root, 'rebuild.json');
  fs.writeFileSync(rebuild, JSON.stringify({ default_branch: 'main', viewer: 'example-builder', pulls: [...JSON.parse(fs.readFileSync(openPulls(f, 'rebuild-open', [[7, j], [2, m]]), 'utf8')).pulls, trainPull] }));
  // The rebuild exactly as printed (only the fixture's --main and --live added): it writes the manifest back.
  const rebuilt = run(f, ...rebuildArgs, '--main', 'main', '--live', rebuild);
  assert.equal(rebuilt.ok, true, JSON.stringify(rebuilt));
  assert.deepEqual(rebuilt.carried, [7]);
  assert.deepEqual((read(first.out).carried || []).map(entry => entry.pr), [7], 'the printed rebuild left the manifest stale');
  assert.equal(f.git('rev-parse', 'toolkit-train/one'), first.result.head, 'the rebuild moved the pushed train branch');
  assert.equal(run(f, 'verify', '--manifest', first.out, '--head', rebuilt.head, '--main', 'main').ok, true);
  // The new train pull request (#51 on the new branch) lands; #50 was closed by build's step.
  const land = path.join(f.root, 'land.json');
  fs.writeFileSync(land, JSON.stringify({ default_branch: 'main', ...checkFacts.live(rebuilt.head, checkFacts.GREEN), merge_states: { 51: 'clean' }, 51: { state: 'OPEN', base: 'main', head: rebuilt.head }, 2: { state: 'OPEN', head: m, body: MEMBER_BODY }, 7: { state: 'OPEN', head: j, body: MEMBER_BODY },
    pulls: [...JSON.parse(fs.readFileSync(openPulls(f, 'land-open', [[7, j], [2, m]]), 'utf8')).pulls, trainPullOf(51, 'toolkit-train/one-r2', rebuilt.head, read(first.out))] }));
  const landed = run(f, 'land', '--manifest', first.out, '--pr', '51', '--head', rebuilt.head, '--main', 'main', '--live', land);
  assert.equal(landed.ok, true, JSON.stringify(landed.problems));
});

test('M2: land and a rebuild of an open train name that step for an unlisted pull request inside a member, not find with the members', t => {
  const f = fixture(t);
  const j = commitOn(f, 'pr-7', f.main, { 'j.txt': 'j\n' });
  const m = commitOn(f, 'pr-2', j, { 'm.txt': 'm\n' });
  const first = buildTrain(f, [f.member(2, m)]);
  const head = first.result.head;
  const trainPull = { number: 50, draft: false, user: { login: 'example-builder' }, base: { ref: 'main' }, head: { sha: head, ref: 'toolkit-train/one', repo: { full_name: 'example/repo' } }, body: train.body(train.checkManifest(read(first.out))) };
  const pulls = [...JSON.parse(fs.readFileSync(openPulls(f, 'open', [[7, j], [2, m]]), 'utf8')).pulls, trainPull];
  const live = path.join(f.root, 'live.json');
  fs.writeFileSync(live, JSON.stringify({ default_branch: 'main', ...checkFacts.live(head, checkFacts.GREEN), merge_states: { 50: 'clean' }, 50: { state: 'OPEN', base: 'main', head }, 2: { state: 'OPEN', head: m, body: MEMBER_BODY }, viewer: 'example-builder', pulls }));
  const step = `${boardStep(7, first.out, 'toolkit-train/one-r2', 50)}; or close #7 or push its next commit first`;
  const inside = `#7 is open and not on this train's manifest, but its head ${j.slice(0, 12)} is inside the train (#2's head holds it): GitHub would mark it merged when the train lands without the train counting it. To board it, ${step}`;
  const landed = run(f, 'land', '--manifest', first.out, '--pr', '50', '--head', head, '--main', 'main', '--live', live);
  assert.deepEqual(landed.problems, [inside]);
  // The rebuild of the open train (on a new branch, replacing #50) names the same step; a new train keeps the find line.
  const again = run(f, 'build', '--manifest', first.out, '--branch', 'toolkit-train/one-r2', '--replaces', '50', '--main', 'main', '--live', live);
  assert.deepEqual(again.problems, [inside]);
  const fresh = buildTrain(f, [f.member(2, m)], { name: 'fresh', live: openPulls(f, 'fresh', [[7, j], [2, m]]) });
  assert.match(fresh.result.problems[0], /Run find with it added \(node "[^"]+\/repo\/scripts\/toolkit-merge-train\.cjs" find --pr 2,7 --out <file>\), then build again; or move #2 off it$/);
});

test('M2: a stacked build never tells a pull request the train below does not list that it lands with that train', t => {
  const f = fixture(t);
  const j = commitOn(f, 'pr-7', f.main, { 'j.txt': 'j\n' });
  const m = commitOn(f, 'pr-2', j, { 'm.txt': 'm\n' });
  const three = f.branch('pr-3', { 'd.txt': 'd\n' });
  const first = buildTrain(f, [f.member(2, m)]);
  const below = { number: 50, draft: false, user: { login: 'example-builder' }, base: { ref: 'main' }, head: { sha: first.result.head, ref: 'toolkit-train/one', repo: { full_name: 'example/repo' } }, body: train.body(train.checkManifest(read(first.out))) };
  const live = path.join(f.root, 'stacked.json');
  fs.writeFileSync(live, JSON.stringify({ default_branch: 'main', viewer: 'example-builder', pulls: [...JSON.parse(fs.readFileSync(openPulls(f, 'open', [[7, j], [3, three]]), 'utf8')).pulls, below] }));
  const onto = { pr: 50, branch: 'toolkit-train/one', head: first.result.head };
  const { result } = buildTrain(f, [f.member(7, j), f.member(3, three)], { name: 'two', live, extra: { onto } });
  assert.deepEqual(result.boarded, [3]);
  assert.deepEqual(result.ejected.map(row => [row.pr, row.reason]), [[7, 'inside the train this one stacks on, which does not list it']]);
  assert.deepEqual(result.next, [`#7: that train cannot land while it holds it unlisted, and this one leaves it off: to board it there, ${boardStep(7, '<train #50\'s manifest>', 'toolkit-train/one-r2', 50)}; or close #7 or push its next commit first (inside the train this one stacks on, which does not list it)`]);
  // One the train below lists still lands with it.
  const listed = buildTrain(f, [f.member(2, m), f.member(3, three)], { name: 'three', live, extra: { onto } });
  assert.deepEqual(listed.result.next, ['#2: it lands with that train; drop it from this one (already on the train this one stacks on)']);
});

test('M3: land refuses a row ejected before boarding whose live head moved inside a member', t => {
  const f = fixture(t);
  const o4 = commitOn(f, 'pr-4', f.main, { 'o4.txt': 'o4\n' });
  const m = commitOn(f, 'pr-2', o4, { 'm.txt': 'm\n' });
  const h4 = commitOn(f, 'pr-4', o4, { 'a.txt': 'one\nTWO from 4\nthree\n' });
  onMain(f, { 'a.txt': 'one\nTWO on main\nthree\n' });
  const { result, out } = buildTrain(f, [f.member(4, h4), f.member(2, m)], { live: openPulls(f, 'open', [[4, h4], [2, m]]) });
  assert.deepEqual(result.boarded, [2]);
  assert.deepEqual(result.ejected.map(row => row.pr), [4]);
  const head = result.head;
  const live = path.join(f.root, 'live.json');
  // #4's author drops the conflicting commit: its live head is o4, which #2's head holds.
  const pulls = JSON.parse(fs.readFileSync(openPulls(f, 'later', [[4, o4], [2, m]]), 'utf8')).pulls;
  fs.writeFileSync(live, JSON.stringify({ default_branch: 'main', ...checkFacts.live(head, checkFacts.GREEN), merge_states: { 70: 'clean' }, 70: { state: 'OPEN', base: 'main', head }, 2: { state: 'OPEN', head: m, body: MEMBER_BODY }, viewer: 'example-builder', pulls }));
  const landed = run(f, 'land', '--manifest', out, '--pr', '70', '--head', head, '--main', 'main', '--live', live);
  assert.equal(landed.ok, false, 'main landed the train and GitHub marked #4 merged, uncounted');
  assert.deepEqual(landed.problems, [`#4 is listed as ejected (it never boarded), but its live head ${o4.slice(0, 12)} is inside the train (#2's head holds it): GitHub would mark it merged when the train lands without the train counting it. To board it, ${boardStep(4, out, '<a new branch>', 70)}; or close #4 or push its next commit first`]);
  // At its ejected head (not inside the train) it holds nothing back.
  fs.writeFileSync(live, JSON.stringify({ ...read(live), pulls: JSON.parse(fs.readFileSync(openPulls(f, 'kept', [[4, h4], [2, m]]), 'utf8')).pulls }));
  assert.equal(run(f, 'land', '--manifest', out, '--pr', '70', '--head', head, '--main', 'main', '--live', live).ok, true);
});

test('M4: a pull request built on an ejected head stays ejected once main reverts the restore of that change', t => {
  const f = fixture(t);
  const one = f.branch('pr-1', { 'b.txt': 'b\n' });
  const two = f.branch('pr-2', { 'c.txt': 'c\n' });
  const first = built(f, [f.member(1, one), f.member(2, two)]);
  const ejected = run(f, 'eject', '--manifest', first.out, '--branch', 'toolkit-train/one', '--pr', '2', '--reason', 'failed review', '--main', 'main');
  assert.equal(ejected.ok, true);
  const revert = ejected.reverts.find(entry => entry.of !== first.result.head).commit;
  f.git('merge', '--quiet', '--no-ff', '--no-edit', 'toolkit-train/one');
  const dependant = commitOn(f, 'pr-5', two, { 'e.txt': 'e\n' });
  // #2 restores its change (merge main, revert the eject revert) and lands; then main reverts that restore.
  f.git('switch', '--quiet', '-C', 'pr-2', two);
  f.git('merge', '--quiet', '--no-edit', 'main');
  f.git('revert', '--no-edit', revert);
  const restore = f.git('rev-parse', 'HEAD');
  f.git('switch', '--quiet', 'main');
  f.git('merge', '--quiet', '--no-ff', '--no-edit', 'pr-2');
  // While main holds the restore, #5 boards (the change it was built on is there).
  assert.deepEqual(buildTrain(f, [f.member(5, dependant)], { name: 'restored' }).result.boarded, [5]);
  f.git('revert', '--no-edit', restore);
  assert.equal(fs.existsSync(path.join(f.repo, 'c.txt')), false);
  const { result } = buildTrain(f, [f.member(5, dependant)], { name: 'after' });
  assert.deepEqual(result.boarded, [], 'main boarded #5 though main no longer holds #2\'s change it was built on');
  assert.match(result.ejected[0].reason, /^it holds [0-9a-f]{12} of #2, ejected from an earlier train by [0-9a-f]{12}, without that eject revert, so it would land without the change it was built on/);
});

test('L8: join\'s refusal for a joiner inside a member ejected after boarding says to rebuild the train without that member', t => {
  const f = fixture(t);
  const x1 = commitOn(f, 'pr-1', f.main, { 'x1.txt': 'x1\n' });
  const x2 = commitOn(f, 'pr-1', x1, { 'x2.txt': 'x2\n' });
  const y = f.branch('pr-2', { 'y.txt': 'y\n' });
  const { result, out } = buildTrain(f, [f.member(1, x2), f.member(2, y)]);
  assert.deepEqual(result.boarded, [1, 2]);
  assert.equal(run(f, 'eject', '--manifest', out, '--branch', 'toolkit-train/one', '--pr', '1', '--reason', 'failed review', '--main', 'main').ok, true);
  const head = f.git('rev-parse', 'toolkit-train/one');
  const add = f.manifestFile({ join: { pr: 50, branch: 'toolkit-train/one', head }, members: [f.member(9, x1)] }, 'add.json');
  const openNow = openPulls(f, 'open', [[9, x1], [2, y], [1, x2]]);
  const joined = run(f, 'join', '--manifest', out, '--add', add, '--main', 'main', '--live', openNow);
  assert.equal(joined.ok, false);
  assert.deepEqual(joined.problems, ['nothing joined', `#9 is inside ejected #1, whose commits stay in the train under the eject revert, so it cannot join this train: rebuild the train without #1 on a new branch (${rebuildOn(out, 'toolkit-train/one-r2', 50)}), follow build's steps to open that train's pull request and close #50, then run find for #9 again and join it to the new train`]);
  // Followed as printed (only the fixture's --main and --live added), #9 then joins the new train.
  const trainPull = { number: 50, draft: false, user: { login: 'example-builder' }, base: { ref: 'main' }, head: { sha: head, ref: 'toolkit-train/one', repo: { full_name: 'example/repo' } }, body: train.body(train.checkManifest(read(out))) };
  const rebuildLive = path.join(f.root, 'rebuild.json');
  fs.writeFileSync(rebuildLive, JSON.stringify({ default_branch: 'main', viewer: 'example-builder', pulls: [...JSON.parse(fs.readFileSync(openNow, 'utf8')).pulls, trainPull] }));
  const rebuilt = run(f, ...printedBuild(joined.problems[1]), '--main', 'main', '--live', rebuildLive);
  assert.equal(rebuilt.ok, true, JSON.stringify(rebuilt));
  assert.deepEqual(read(out).members.map(entry => entry.pr), [2]);
  assert.equal(f.git('rev-parse', 'toolkit-train/one'), head, 'the rebuild moved the pushed train branch');
  const again = f.manifestFile({ join: { pr: 51, branch: 'toolkit-train/one-r2', head: rebuilt.head }, members: [f.member(9, x1)] }, 'again.json');
  const rejoined = run(f, 'join', '--manifest', out, '--add', again, '--main', 'main', '--live', openNow);
  assert.equal(rejoined.ok, true, JSON.stringify(rejoined.problems));
});

test('L4: join refuses a row ejected before boarding whose live head moved inside a joiner, as land does', t => {
  const f = fixture(t);
  const o4 = commitOn(f, 'pr-4', f.main, { 'o4.txt': 'o4\n' });
  const h4 = commitOn(f, 'pr-4', o4, { 'a.txt': 'one\nTWO from 4\nthree\n' });
  const y = f.branch('pr-2', { 'y.txt': 'y\n' });
  onMain(f, { 'a.txt': 'one\nTWO on main\nthree\n' });
  const { result, out } = buildTrain(f, [f.member(4, h4), f.member(2, y)], { live: openPulls(f, 'open', [[4, h4], [2, y]]) });
  assert.deepEqual(result.boarded, [2]);
  assert.deepEqual(result.ejected.map(row => row.pr), [4]);
  // #6 is built on #4's first commit, and #4's author drops the conflicting commit: its live head is o4.
  const six = commitOn(f, 'pr-6', o4, { 's.txt': 's\n' });
  const add = f.manifestFile({ join: { pr: 50, branch: 'toolkit-train/one', head: result.head }, members: [f.member(6, six)] }, 'add.json');
  const joined = run(f, 'join', '--manifest', out, '--add', add, '--main', 'main', '--live', openPulls(f, 'later', [[4, o4], [2, y], [6, six]]));
  assert.equal(joined.ok, false, 'join took #6 though #4, never boarded, would land inside it uncounted');
  assert.equal(joined.problems[0], 'nothing joined');
  assert.match(joined.problems[1], new RegExp(`^#4 is listed as ejected \\(it never boarded\\), but its live head ${o4.slice(0, 12)} is inside the train \\(#6's head holds it\\)`));
});

test('row 3: a ready land starts the landed check once, in its merge step', t => {
  const f = fixture(t);
  const one = f.branch('pr-1', { 'b.txt': 'b\n' });
  const { result, out } = built(f, [f.member(1, one)]);
  const live = path.join(f.root, 'live.json');
  fs.writeFileSync(live, JSON.stringify({ default_branch: 'main', ...routeFacts(result.head, [[1, one]]), ...checkFacts.live(result.head, checkFacts.GREEN), 50: { state: 'OPEN', base: 'main', head: result.head, body: MEMBER_BODY }, 1: { state: 'OPEN', head: one, body: MEMBER_BODY } }));
  const landing = train.run(['land', '--manifest', out, '--pr', '50', '--head', result.head, '--main', 'main', '--live', live], f.repo, f.opts);
  assert.equal(landing.ok, true, landing.problems.join('\n'));
  const check = `start ${new (require('../scripts/toolkit-landing-commands.cjs').LandingCommands)().node('toolkit-landed-check.cjs', '--pr 50 --wait 45')} as one background wait (it reads main's push checks at the landed commit) and report a red main this turn, naming the failing jobs it names, before the next train or merge lands on it`;
  const refused = new (require('../scripts/toolkit-landing-commands.cjs').LandingCommands)().refused(50, result.head);
  // The installed copy by its absolute path, never the checkout's repo/scripts path.
  assert.match(check, /^start node "[^"]+\/repo\/scripts\/toolkit-landed-check\.cjs" --pr 50 --wait 45 /);
  assert.equal(landing.steps.filter(step => step.includes('toolkit-landed-check.cjs')).length, 0, 'a second wait on the same commit');
  assert.ok(landing.merge_step.endsWith(`Once it has merged, ${check}; ${refused}`), landing.merge_step);
  f.governed({ auto_merge: 'after-gates' });
  const auto = train.run(['land', '--manifest', out, '--pr', '50', '--head', result.head, '--main', 'main', '--live', live], f.repo, f.opts);
  assert.equal(auto.merge.route, 'auto', JSON.stringify(auto.merge));
  // The exact merge shape the merge hold lets through and the owner's auto mode rule names: no --repo.
  assert.equal(auto.merge_step, `run gh pr merge 50 --merge --match-head-commit ${result.head} (alone, in this repository's folder) with no ask, then ${check}, and post one short notice once it reports: what landed, main's push checks result, its effect and how to undo it; ${refused}`);
});

// PR 1858 G2 M3: an open train's branch is pushed, and a rebuild starts again from main, so it is no
// fast-forward and Toolkit's guard refuses the force push it would need. Red on main: build reset the
// open train's own branch (the printed rebuilds named it), leaving a branch that cannot be pushed.
test('M3: a rebuild of an open train never moves its pushed branch: it goes on a new branch that replaces the train pull request', t => {
  const f = fixture(t);
  const one = f.branch('pr-1', { 'b.txt': 'b\n' });
  const first = built(f, [f.member(1, one)]);
  const pushed = first.result.head;
  onMain(f, { 'm.txt': 'main moves on\n' });
  // Train #50 is open on toolkit-train/one, and train #60 is stacked on it.
  const live = path.join(f.root, 'open.json');
  fs.writeFileSync(live, JSON.stringify({ default_branch: 'main', viewer: 'example-builder', pulls: [trainPullOf(50, 'toolkit-train/one', pushed, read(first.out)),
    trainPullOf(60, 'toolkit-train/two', pushed, read(first.out), 'toolkit-train/one')] }));
  const same = run(f, 'build', '--manifest', first.out, '--branch', 'toolkit-train/one', '--main', 'main', '--live', live);
  assert.equal(same.ok, false, 'build rebuilt the open train on its pushed branch');
  assert.deepEqual(same.problems, [`train #50 is open on toolkit-train/one, and a pushed train branch only moves forward (a rebuild is no fast-forward, and a force push is refused), so rebuild it on a new branch: ${rebuildOn(first.out, 'toolkit-train/one-r2', 50)}; build then names the steps that open the new train pull request and close #50`]);
  assert.equal(f.git('rev-parse', 'toolkit-train/one'), pushed);
  // Followed as printed: a new branch on main, the old one as pushed, and the steps that replace #50 (and leave closing #60 above it to the owner).
  const rebuilt = run(f, ...printedBuild(same.problems[0]), '--main', 'main', '--live', live);
  assert.equal(rebuilt.ok, true, JSON.stringify(rebuilt));
  assert.equal(rebuilt.branch, 'toolkit-train/one-r2');
  assert.equal(rebuilt.replaces, 50);
  assert.equal(f.git('rev-parse', 'toolkit-train/one'), pushed, 'the rebuild moved the pushed train branch');
  assert.equal(f.git('rev-parse', 'toolkit-train/one-r2'), rebuilt.head);
  assert.equal(spawnSync('git', ['merge-base', '--is-ancestor', f.git('rev-parse', 'main'), rebuilt.head], { cwd: f.repo }).status, 0, 'the rebuild is on main');
  const close = new (require('../scripts/toolkit-landing-commands.cjs').LandingCommands)().train('close-replaced', `--manifest ${quotedWord(first.out)} --pr <the new train's number>`);
  assert.deepEqual(rebuilt.steps, [
    `push toolkit-train/one-r2 (git push origin toolkit-train/one-r2) and open its train pull request (gh pr create --head toolkit-train/one-r2 --base main, with the body from body), then close train #50, which this train replaces, with ${close}`,
    'train #60 is stacked on #50\'s old branch: no train replaces it, so closing it is the owner\'s: ask them, then run find for its members, which boards them behind this train',
  ]);
  // --replaces names an open train pull request here, and only build takes it.
  const none = run(f, 'build', '--manifest', first.out, '--branch', 'toolkit-train/one-r3', '--replaces', '99', '--main', 'main', '--live', live);
  assert.deepEqual(none.problems, ['#99 is no open train pull request here, so there is nothing to replace: drop --replaces, or run find again']);
  assert.throws(() => run(f, 'verify', '--manifest', first.out, '--head', pushed, '--replaces', '50'), /--replaces takes, for build only/);
  assert.throws(() => run(f, 'build', '--manifest', first.out, '--branch', 'x', '--replaces', 'fifty'), /--replaces takes, for build only/);
  // A train already rebuilt once goes on its next branch.
  assert.equal(steps.nextBranch('toolkit-train/one-r2'), 'toolkit-train/one-r3');
  assert.equal(steps.nextBranch('toolkit-train/one-r9'), 'toolkit-train/one-r10');
});

// PR 1858 G2 L7: a train built beside an open train (--separate) keeps that reason when it is rebuilt.
// Red on main: the printed rebuild dropped it, and build refused with "or pass --separate".
test('L7: the rebuild of a train built beside an open train keeps the reason it runs beside it', t => {
  const f = fixture(t);
  const one = f.branch('pr-1', { 'b.txt': 'b\n' });
  const two = f.branch('pr-2', { 'c.txt': 'c\n' });
  const first = built(f, [f.member(1, one)]);
  const besideLive = path.join(f.root, 'beside.json');
  fs.writeFileSync(besideLive, JSON.stringify({ default_branch: 'main', pulls: [trainPullOf(50, 'toolkit-train/one', first.result.head, read(first.out))] }));
  const second = buildTrain(f, [f.member(2, two)], { name: 'two', live: besideLive, extra: {} });
  assert.equal(second.result.ok, false, 'control: a build beside an open train refuses without --separate');
  const out = path.join(f.root, 'two.json');
  const made = run(f, 'build', '--manifest', f.manifestFile({ members: [f.member(2, two)] }, 'two-in.json'), '--branch', 'toolkit-train/two', '--main', 'main', '--live', besideLive, '--separate', 'train 50 waits on a red CI', '--out', out);
  assert.equal(made.ok, true, JSON.stringify(made));
  const both = path.join(f.root, 'both.json');
  fs.writeFileSync(both, JSON.stringify({ default_branch: 'main', viewer: 'example-builder', pulls: [...read(besideLive).pulls, trainPullOf(60, 'toolkit-train/two', made.head, read(out))] }));
  const refused = run(f, 'build', '--manifest', out, '--branch', 'toolkit-train/two', '--main', 'main', '--live', both);
  assert.equal(refused.ok, false);
  const rebuilt = run(f, ...printedBuild(refused.problems[0]), '--main', 'main', '--live', both);
  assert.equal(rebuilt.ok, true, JSON.stringify(rebuilt.problems));
  assert.equal(rebuilt.separate, 'train 50 waits on a red CI');
  assert.equal(read(out).separate, 'train 50 waits on a red CI', 'the reason stays with the rebuilt train');
});

// PR 1858 G2 L6: for a joiner, the find line join names writes a join, so the next step is join, not build.
// Red on main: it said "then build again".
test('L6: join\'s refusal for an unlisted pull request inside a joiner says to join again, and following it joins', t => {
  const f = fixture(t);
  const one = f.branch('pr-1', { 'b.txt': 'b\n' });
  const eight = commitOn(f, 'pr-8', f.main, { 'e.txt': 'e\n' });
  const three = commitOn(f, 'pr-3', eight, { 't.txt': 't\n' });
  const { result, out } = buildTrain(f, [f.member(1, one)]);
  const add = f.manifestFile({ join: { pr: 50, branch: 'toolkit-train/one', head: result.head }, members: [f.member(3, three)] }, 'add.json');
  const joined = run(f, 'join', '--manifest', out, '--add', add, '--main', 'main', '--live', openPulls(f, 'open', [[8, eight], [3, three], [1, one]]));
  assert.equal(joined.ok, false);
  assert.equal(joined.problems[0], 'nothing joined');
  assert.match(joined.problems[1], /Run find with it added \(node "[^"]+\/repo\/scripts\/toolkit-merge-train\.cjs" find --pr 1,3,8 --out <file>\), then join again; or move #3 off it$/);
  // Followed: find with #8 added writes a join (#1 is on the open train), and join boards #3 with #8 carried.
  const found = path.join(f.root, 'found.json');
  const facts = findFacts(f, { ready: [[3, three], [8, eight]], trains: [{ pr: 50, branch: 'toolkit-train/one', head: result.head, members: [[1, one]] }], main: RUNNING });
  const written = run(f, 'find', '--out', found, '--pr', '1,3,8', '--live', facts);
  assert.equal(written.written, true, JSON.stringify(written));
  assert.equal(read(found).join.pr, 50, JSON.stringify(read(found)));
  const again = run(f, 'join', '--manifest', out, '--add', found, '--main', 'main', '--live', openPulls(f, 'again', [[8, eight], [3, three], [1, one]]));
  assert.equal(again.ok, true, JSON.stringify(again.problems));
  assert.deepEqual([again.joined, again.carried], [[3], [8]]);
});
