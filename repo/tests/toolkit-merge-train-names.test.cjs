'use strict';

// What a train build and join check before they touch a branch: the name build makes, the train it replaces,
// the branch names every train command reads, and the cap with a carried member in it.
// Red before: build reused a branch already on GitHub, so its push was refused; --replaces closed a train it
// did not rebuild, or another account's; find read a default branch it could not name as one nothing is based
// on; names Git allows were refused; and a stacked train's steps named main on any repository.
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const train = require('../scripts/toolkit-merge-train.cjs');
const { GitHubFacts, plainRef, refProblem } = require('../scripts/toolkit-merge-train-finder.cjs');
const { fixture, built } = require('./support/merge-train-fixture.cjs');
const { buildTrain, commitOn, read, run } = require('./support/merge-train-carried.cjs');
const { facts } = require('./support/landing-facts.cjs');

const ONE = 'toolkit-train/one';
const amend = (file, change) => { const value = read(file); change(value); fs.writeFileSync(file, JSON.stringify(value)); return file; };
const build = (f, members, branch, live, ...more) => run(f, 'build', '--manifest', f.manifestFile({ members }), '--branch', branch, '--main', 'main', '--live', live, '--out', path.join(f.root, 'built.json'), ...more);

// Git's own upkeep once outlived a test and left its folder behind, which failed the whole run (#2249).
test('the scratch repository starts no background git upkeep', t => {
  const f = fixture(t);
  const one = f.branch('pr-1', { 'b.txt': 'b\n' });
  const merged = spawnSync('git', ['merge', '--no-ff', '-m', 'merge', one], { cwd: f.repo, encoding: 'utf8', env: { ...process.env, GIT_TRACE: '1' } });
  assert.equal(merged.status, 0, merged.stderr);
  assert.match(merged.stderr, /trace: built-in: git merge/);
  assert.doesNotMatch(merged.stderr, /maintenance|repack|\bgc\b/);
});

test('build refuses a branch that is on GitHub already and names the next free one, which then builds', t => {
  const f = fixture(t);
  const one = f.branch('pr-1', { 'b.txt': 'b\n' });
  // No open train: these are branches of landed and closed ones.
  const live = amend(facts(f, {}), value => { value.branches = [ONE, `${ONE}-r2`, 'toolkit-train/one-more', 'toolkit-train/other']; });
  const taken = build(f, [f.member(1, one)], ONE, live);
  assert.equal(taken.ok, false, JSON.stringify(taken));
  assert.deepEqual(taken.problems, [`${ONE} is already a branch on GitHub, and a pushed train branch only moves forward (this build is no fast-forward of it, and a force push is refused): build again with --branch ${ONE}-r3, which is free`]);
  assert.equal(f.git('branch', '--list', ONE), '', 'nothing was made');
  assert.deepEqual(build(f, [f.member(1, one)], `${ONE}-r2`, live).problems.map(text => /--branch (\S+), which is free$/.exec(text)[1]), [`${ONE}-r3`]);
  assert.equal(build(f, [f.member(1, one)], `${ONE}-r3`, live).ok, true);
  assert.equal(build(f, [f.member(1, one)], 'toolkit-train/on', live).ok, true, 'a name only others start with is free');
});

test('the branches on GitHub are read by prefix, and a read that fails throws', () => {
  const asked = [];
  const answer = { status: 0, stdout: '{"ref":"refs/heads/toolkit-train/one"}\n{"ref":"refs/heads/toolkit-train/one-r2"}\n', stderr: '' };
  const reader = result => new GitHubFacts('example/repo', { spawn: (file, args) => { asked.push(args); return result; } });
  assert.deepEqual(reader(answer).branches(ONE), [ONE, `${ONE}-r2`]);
  assert.ok(asked[0].some(arg => arg.startsWith('repos/example/repo/git/matching-refs/heads/toolkit-train/one?')), JSON.stringify(asked[0]));
  assert.throws(() => reader({ status: 1, stdout: '', stderr: 'gh: Server Error (HTTP 502)' }).branches(ONE), /502/);
});

test('build replaces only an open train of ours whose body lists one of its pull requests', t => {
  const f = fixture(t);
  const heads = { 1: f.branch('pr-1', { 'b.txt': 'b\n' }), 2: f.branch('pr-2', { 'c.txt': 'c\n' }) };
  heads[50] = built(f, [f.member(1, heads[1])]).result.head;
  const live = () => facts(f, { heads, waiting: [2], trains: [{ pr: 50, branch: ONE, members: [1] }] });
  const other = build(f, [f.member(2, heads[2])], `${ONE}-r2`, live(), '--replaces', '50');
  assert.equal(other.ok, false, JSON.stringify(other));
  assert.deepEqual(other.problems, ["train #50's body lists none of this manifest's pull requests, so this build would close a train it does not rebuild: name the train these pull requests are on with --replaces, or drop it"]);
  // Another account's train, though it lists the same pull request.
  const theirs = build(f, [f.member(1, heads[1])], `${ONE}-r2`, amend(live(), value => { value.pulls.find(pull => pull.number === 50).user.login = 'teammate-2'; }), '--replaces', '50');
  assert.equal(theirs.ok, false, JSON.stringify(theirs));
  assert.match(theirs.problems.join('\n'), /#50 .*teammate-2.*so it is not ours to replace either: drop --replaces$/);
  // Our own login unread: refused for that, never called another account's.
  const unread = build(f, [f.member(1, heads[1])], `${ONE}-r2`, amend(live(), value => { delete value.viewer; }), '--replaces', '50');
  assert.equal(unread.ok, false, JSON.stringify(unread));
  assert.match(unread.problems.join('\n'), /^your GitHub login could not be read .*then run it again$/);
  assert.equal(f.git('branch', '--list', `${ONE}-r2`), '', 'nothing was made');
  // Ours, listing one of them: replaced, with more aboard.
  const ours = build(f, [f.member(1, heads[1]), f.member(2, heads[2])], `${ONE}-r2`, live(), '--replaces', '50');
  assert.equal(ours.ok, true, JSON.stringify(ours));
  assert.equal(ours.replaces, 50);
});

test('the train a build replaces lists the pull requests its page shows, whatever stands hidden between them', t => {
  const f = fixture(t);
  const heads = { 1: f.branch('pr-1', { 'b.txt': 'b\n' }), 2: f.branch('pr-2', { 'c.txt': 'c\n' }) };
  heads[50] = built(f, [f.member(1, heads[1]), f.member(2, heads[2])]).result.head;
  const live = change => amend(facts(f, { heads, waiting: [], trains: [{ pr: 50, branch: ONE, members: [1, 2] }] }), value => { const open = value.pulls.find(pull => pull.number === 50); open.body = change(open.body); });
  const top = body => body.replace(/^## Merge train/m, '<!--\n### Ejected\n-->\n\n$&'), cut = body => body.replace(/^\| [^\n]*#2 /m, '\n### Ejected\n\n$&');
  const ask = change => build(f, [f.member(2, heads[2])], `${ONE}-r2`, live(change), '--replaces', '50');
  assert.match(ask(cut).problems?.join('\n') ?? '', /body lists none of this manifest's pull requests/, 'under a heading the page shows');
  const hidden = ask(top);
  assert.equal(hidden.ok, true, JSON.stringify(hidden));
});

test('find refuses a default branch it cannot read as one, as build does, rather than skipping every pull request', t => {
  const f = fixture(t);
  for (const [value, why] of [[null, 'is no branch name'], ['', 'is no branch name'], ['main..x', 'is no branch name'], ['a;b', "has a character Toolkit's merge trains do not support"]]) {
    const live = amend(facts(f, { ready: [2, 4] }), given => { given.default_branch = value; });
    assert.throws(() => run(f, 'find', '--out', path.join(f.root, 'found.json'), '--live', live), error => error.message.includes(`the default branch of example/repo read as ${JSON.stringify(value)}, which ${why}`), JSON.stringify(value));
  }
  const named = amend(facts(f, { ready: [2, 4] }), given => { given.default_branch = '_main'; for (const pull of given.pulls) pull.base.ref = '_main'; });
  assert.deepEqual(run(f, 'find', '--out', path.join(f.root, 'found.json'), '--live', named).ready, ['#2', '#4']);
});

test('a train takes the branch names Git takes, says which ones it does not support, and never an option, a path or a range', t => {
  const f = fixture(t);
  const git = name => spawnSync('git', ['check-ref-format', '--branch', name], { cwd: f.repo, encoding: 'utf8' }).status === 0;
  const CAFE = `caf${String.fromCodePoint(0xe9)}`, HAN = `${String.fromCodePoint(0x4e3b, 0x7ebf)}/one`;
  for (const name of ['main', '_main', 'release+1', 'dev@x', 'feat#1', 'a=b', 'v1.2-rc', CAFE, HAN, 'toolkit-train/one-r2']) {
    assert.equal(git(name), true, `Git: ${name}`);
    assert.equal(plainRef(name), true, name);
  }
  for (const name of ['', '-x', '--upload-pack=x', '@', '@{-1}', 'a@{1}', 'main..x', 'a...b', 'a b', 'a\nb', 'a~1', 'a^', 'a:b', 'a?', 'a*', 'a[b', 'a\\b', '/a', 'a/', 'a//b', '.a', 'a/.b', 'a.lock', 'a.', '../a']) {
    assert.equal(refProblem(name), 'is no branch name', JSON.stringify(name));
  }
  // Git allows these, but a shell acts on them, and a train prints its branch names in commands.
  for (const name of ['a;b', 'a$b', 'a`b', "a'b", 'a"b', 'a&b', 'a|b', 'a(b', '+a', '#a', '@a', '=a']) {
    assert.equal(git(name), true, `Git: ${name}`);
    assert.match(refProblem(name) || '', /^has a character Toolkit's merge trains do not support/, name);
  }
  for (const name of [null, undefined, 7]) assert.equal(refProblem(name), 'is no branch name');
});

test('a stacked train and a rebuilt one print steps against the default branch GitHub names', t => {
  const f = fixture(t);
  const heads = { 1: f.branch('pr-1', { 'b.txt': 'b\n' }), 2: f.branch('pr-2', { 'c.txt': 'c\n' }) };
  heads[50] = built(f, [f.member(1, heads[1])]).result.head;
  const live = amend(facts(f, { heads, waiting: [1, 2], trains: [{ pr: 50, branch: ONE, members: [1] }] }), value => { value.default_branch = 'trunk'; for (const pull of value.pulls) pull.base.ref = 'trunk'; });
  const below = f.manifestFile({ onto: { pr: 50, branch: ONE, head: heads[50] }, members: [f.member(2, heads[2])] }, 'two-in.json');
  const stacked = run(f, 'build', '--manifest', below, '--branch', 'toolkit-train/two', '--main', 'main', '--live', live, '--out', path.join(f.root, 'two.json'));
  assert.equal(stacked.ok, true, JSON.stringify(stacked));
  const steps = stacked.steps.join('\n');
  assert.match(steps, /against train #50's branch, not trunk: gh pr create/);
  assert.match(steps, /once train #50 lands: gh pr edit toolkit-train\/two --base trunk, then /);
  const rebuilt = build(f, [f.member(1, heads[1])], `${ONE}-r2`, live, '--replaces', '50');
  assert.equal(rebuilt.ok, true, JSON.stringify(rebuilt));
  assert.match(rebuilt.steps[0], /gh pr create --head toolkit-train\/one-r2 --base trunk, /);
});

// Train #52 is stacked above #51, so #52's open head holds every commit of #51, a hand-made one too. Red
// before: named as #51's `onto`, #52 vouched for that commit and the join went through.
test('a stacked join refuses an onto that names a train stacked above the joined one', t => {
  const f = fixture(t);
  const heads = { 1: f.branch('pr-1', { 'b.txt': 'b\n' }), 2: f.branch('pr-2', { 'c.txt': 'c\n' }), 3: f.branch('pr-3', { 'd.txt': 'd\n' }), 4: f.branch('pr-4', { 'e.txt': 'e\n' }) };
  heads[50] = built(f, [f.member(1, heads[1])]).result.head;
  // #51: a hand-made commit on #50's head, then #2 boarded; #52 stacked on it.
  const hand = commitOn(f, 'hand', heads[50], { 'hand.txt': 'not reviewed\n' });
  const boardOn = (from, pr) => {
    f.git('switch', '--quiet', '--detach', from);
    f.git('merge', '--quiet', '--no-ff', '--no-edit', '-m', `Merge train: board #${pr} at ${heads[pr].slice(0, 12)}`, heads[pr]);
    const head = f.git('rev-parse', 'HEAD');
    f.git('switch', '--quiet', 'main');
    return head;
  };
  heads[51] = boardOn(hand, 2);
  heads[52] = boardOn(heads[51], 4);
  f.git('branch', 'toolkit-train/two', heads[51]);
  const trains = [{ pr: 50, branch: ONE, members: [1] }, { pr: 51, branch: 'toolkit-train/two', base: ONE, members: [2] }, { pr: 52, branch: 'toolkit-train/three', base: 'toolkit-train/two', members: [4] }];
  const live = facts(f, { heads, waiting: [3], trains });
  const add = f.manifestFile({ join: { pr: 51, branch: 'toolkit-train/two', head: heads[51] }, members: [f.member(3, heads[3])] }, 'add.json');
  const manifest = f.manifestFile({ stacked: true, onto: { pr: 52, branch: 'toolkit-train/three', head: hand }, members: [f.member(2, heads[2])] }, 'two.json');
  let said;
  try { said = JSON.stringify(run(f, 'join', '--manifest', manifest, '--add', add, '--main', 'main', '--live', live)); } catch (error) { said = error.message; }
  assert.match(said, /this train's manifest says it stacks on train #52 \(toolkit-train\/three\), but the train being joined \(#51, toolkit-train\/two\) is based on toolkit-train\/one, so #52 is not the train below it/);
  assert.equal(f.git('rev-parse', 'toolkit-train/two'), heads[51], 'nothing joined');
});

// The cap counts every pull request the train holds. Ten are refused elsewhere; here exactly nine board.
test('a train of exactly nine pull requests, a carried one included, builds and joins', t => {
  const f = fixture(t);
  assert.equal(train.MAX_MEMBERS, 9);
  const inside = commitOn(f, 'pr-1', f.main, { 'm1.txt': '1\n' });
  const heads = [inside, commitOn(f, 'pr-2', inside, { 'm2.txt': '2\n' }), ...[3, 4, 5, 6, 7, 8, 9].map(pr => f.branch(`pr-${pr}`, { [`m${pr}.txt`]: `${pr}\n` }))];
  const members = heads.map((head, index) => f.member(index + 1, head));
  const order = [members[1], members[0], ...members.slice(2)]; // #2 first, so #1 is inside it: carried
  const full = buildTrain(f, order, { name: 'full' });
  assert.equal(full.result.ok, true, JSON.stringify(full.result));
  assert.deepEqual([full.manifest.members.length, full.manifest.carried.map(entry => entry.pr)], [8, [1]]);
  // Eight aboard, then the ninth joins; a tenth does not.
  const eight = buildTrain(f, order.slice(0, 8), { name: 'eight' });
  assert.equal(eight.result.ok, true, JSON.stringify(eight.result));
  const join = (...joiners) => run(f, 'join', '--manifest', eight.out, '--add', f.manifestFile({ join: { pr: 50, branch: 'toolkit-train/eight', head: f.git('rev-parse', 'toolkit-train/eight') }, members: joiners }, 'add.json'), '--main', 'main', '--live', f.noTrains);
  const joined = join(members[8]);
  assert.equal(joined.ok, true, JSON.stringify(joined));
  assert.deepEqual(joined.joined, [9]);
  assert.throws(() => join(f.member(10, f.branch('pr-10', { 'm10.txt': '10\n' }))), /a train holds at most 9 pull requests, carried ones included; this one has 9/);
});
