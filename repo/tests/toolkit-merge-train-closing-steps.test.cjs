'use strict';

// The way out each merge train command prints for a closing word on a task no member closes
// (toolkit-merge-train-closing.cjs), followed to its end on a scratch repository. That verify finds such a word is
// tested in toolkit-merge-train-stowaway-base.test.cjs; these are apart from it so each file keeps well inside the
// per-file time budget on a busy Windows runner.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const test = require('node:test');
const trainScript = require('../scripts/toolkit-merge-train.cjs');
const { fixture, built } = require('./support/merge-train-fixture.cjs');
const { run } = require('./support/merge-train-carried.cjs');

// PR 2201 G2 M1: the refusal named an eject, which verifies first and so refused, and a reword of a pushed commit,
// which needs a force push. These follow what each command prints to its end, on a train a stray commit is in.
const STRAY = 'Say it once, the same fix\n\n#1808 row 132: more';
const verifyTrain = (f, manifest, head) => trainScript.run(['verify', '--manifest', manifest, '--head', head, '--main', 'main'], f.repo, f.opts);
const read = file => JSON.parse(fs.readFileSync(file, 'utf8'));

test('the step verify prints for a stray closing word works on an open train: it is rebuilt without that member', t => {
  const f = fixture(t);
  // #1 closes #1808 while #3 joins, so the train holds a bump revert its rebuild will not; then #1 keeps #1808 open.
  const members = [f.member(1, f.branch('pr-1', { 'b.txt': 'b\n' }, undefined, STRAY), { links: ['Closes #1808'] }), f.member(2, f.branch('pr-2', { 'c.txt': 'c\n' }))];
  const first = built(f, members);
  const { out } = first;
  const add = f.manifestFile({ join: { pr: 50, branch: 'toolkit-train/one', head: first.result.head }, members: [f.member(3, f.branch('pr-3', { 'd.txt': 'd\n' }))] }, 'add.json');
  const result = run(f, 'join', '--manifest', out, '--add', add, '--main', 'main', '--live', first.open);
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.equal(read(out).rebumps.length, 1);
  assert.equal(verifyTrain(f, out, result.head).ok, true);
  fs.writeFileSync(out, JSON.stringify({ ...read(out), members: read(out).members.map(member => (member.pr === 1 ? { ...member, links: ['Refs #1808'] } : member)) }));
  const stray = verifyTrain(f, out, result.head).problems;
  assert.equal(stray.length, 1);
  assert.doesNotMatch(stray[0], /eject #1/);
  assert.match(stray[0], /rebuild the train without #1: take its entry out of the manifest's "members" and run build again/);
  assert.match(stray[0], /a new branch and pull request/);
  // Followed: the entry goes, build refuses the open train's branch with the line that works, and that line builds.
  fs.writeFileSync(out, JSON.stringify({ ...read(out), members: read(out).members.filter(member => member.pr !== 1) }));
  const open = f.openTrain(result.head, { members: [[1, members[0].head], [2, members[1].head]] });
  const build = (...args) => trainScript.run(['build', '--manifest', out, ...args, '--main', 'main', '--live', open, '--out', out], f.repo, f.opts);
  const refused = build('--branch', 'toolkit-train/one');
  assert.match(refused.problems.join('\n'), /--branch toolkit-train\/one-r2 --replaces 50 /);
  const rebuilt = build('--branch', 'toolkit-train/one-r2', '--replaces', '50');
  assert.equal(rebuilt.ok, true, JSON.stringify(rebuilt));
  assert.deepEqual(rebuilt.boarded, [2, 3]);
  const after = verifyTrain(f, out, rebuilt.head);
  assert.equal(after.ok, true, after.problems.join('\n'));
});

test('a stray closing word on a train: another member still ejects and the push step waits; its own eject is refused, naming the rebuild', t => {
  const f = fixture(t);
  // #3 closes #34 itself: its eject leaves "Fixes #34" in the train with no member left that closes it.
  const members = [f.member(1, f.branch('pr-1', { 'b.txt': 'b\n' }, undefined, STRAY)), f.member(2, f.branch('pr-2', { 'c.txt': 'c\n' })),
    f.member(3, f.branch('pr-3', { 'd.txt': 'd\n' }, undefined, 'Fixes #34'), { links: ['Closes #34'] })];
  const { result, out } = built(f, members);
  const eject = pr => run(f, 'eject', '--manifest', out, '--branch', 'toolkit-train/one', '--pr', String(pr), '--reason', 'failed review', '--main', 'main');
  const before = fs.readFileSync(out, 'utf8');
  for (const [pr, target] of [[1, '#1808'], [3, '#34']]) {
    const refused = eject(pr);
    assert.equal(refused.ok, false);
    assert.equal(refused.problems.length, 2, refused.problems.join('\n'));
    assert.match(refused.problems[0], new RegExp(`^an eject reverts #${pr}'s change but leaves its commits in the train`));
    assert.match(refused.problems[1], new RegExp(`closes ${target} when it reaches main.*no member left on the train closes ${target}: rebuild the train without #${pr}: take its entry out`));
    assert.doesNotMatch(refused.problems[1], /does finish/);
  }
  assert.equal(f.git('rev-parse', 'toolkit-train/one'), result.head);
  assert.equal(fs.readFileSync(out, 'utf8'), before);
  const ejected = eject(2);
  assert.equal(ejected.ok, true, JSON.stringify(ejected));
  assert.deepEqual(ejected.members, [1, 3]);
  assert.match(ejected.next[0], /^do not push toolkit-train\/one: verify refuses it as it stands: commit .* closes #1808 /);
  assert.doesNotMatch(ejected.next.join('\n'), /\(no force\)/);
  // PR 2201 G2 L6. Red before: it said to run this again, and the same eject fails, as #2 is no member now.
  const step = /if #1 does finish #1808, put "(Closes #1808)" on a line of its own in #1's body and in its "links" in the manifest, then run node "[^"]+\/toolkit-merge-train\.cjs" (verify [^;]+); otherwise rebuild the train without #1/.exec(ejected.next[0]);
  assert.ok(step, ejected.next[0]);
  assert.throws(() => eject(2), /#2 is not a member of this train/);
  const left = read(out);
  left.members.find(member => member.pr === 1).links = [step[1]];
  fs.writeFileSync(out, JSON.stringify(left));
  const checked = trainScript.run([...step[2].matchAll(/"([^"]+)"|(\S+)/g)].map(([, quoted, word]) => quoted || word), f.repo, f.opts);
  assert.equal(checked.ok, true, JSON.stringify(checked.problems));
});

test('join refuses a joiner with a stray closing word before it says to push, and the step it prints joins the others', t => {
  const f = fixture(t);
  const first = built(f, [f.member(1, f.branch('pr-1', { 'b.txt': 'b\n' }))]);
  const joiners = [f.member(2, f.branch('pr-2', { 'c.txt': 'c\n' }, undefined, STRAY)), f.member(3, f.branch('pr-3', { 'd.txt': 'd\n' }))];
  const before = fs.readFileSync(first.out, 'utf8');
  const join = (members, name) => run(f, 'join', '--manifest', first.out, '--add', f.manifestFile({ join: { pr: 50, branch: 'toolkit-train/one', head: first.result.head }, members }, name), '--main', 'main', '--live', first.open);
  const refused = join(joiners, 'both.json');
  assert.equal(refused.ok, false);
  assert.equal(refused.next, undefined);
  assert.equal(refused.problems[0], 'nothing joined');
  assert.match(refused.problems[1], /of #2, lines 1-3 .* closes #1808 .*leave #2 out: run find for the others \(.*find --pr 3 --out <file>\), then join with the manifest it writes/);
  assert.equal(f.git('rev-parse', 'toolkit-train/one'), first.result.head);
  assert.equal(fs.readFileSync(first.out, 'utf8'), before);
  assert.match(join([joiners[0]], 'alone.json').problems[1], /leave #2 off this train/);
  const joined = join([joiners[1]], 'rest.json');
  assert.equal(joined.ok, true, JSON.stringify(joined));
  assert.equal(verifyTrain(f, first.out, joined.head).ok, true);
});

test('a stray closing word in a carrier frees what it carried: the printed step lands that one', t => {
  const f = fixture(t);
  const one = f.branch('pr-1', { 'b.txt': 'b\n' });
  f.git('switch', '--quiet', '-c', 'pr-2', one);
  f.git('commit', '--quiet', '--allow-empty', '-m', STRAY);
  const two = f.git('rev-parse', 'HEAD');
  f.git('switch', '--quiet', 'main');
  const { result, out } = built(f, [f.member(2, two), f.member(1, one)]);
  assert.deepEqual(result.carried, [1]);
  const [problem, ...more] = verifyTrain(f, out, result.head).problems;
  assert.deepEqual(more, []);
  assert.match(problem, /rebuild the train without #2: take its entry out of the manifest's "members", move #1 from "carried" to "members" and run build again/);
  const value = read(out);
  fs.writeFileSync(out, JSON.stringify({ ...value, members: value.carried, carried: [] }));
  const rebuilt = run(f, 'build', '--manifest', out, '--branch', 'toolkit-train/two', '--main', 'main', '--live', f.noTrains, '--out', out);
  assert.deepEqual(rebuilt.boarded, [1]);
  assert.equal(verifyTrain(f, out, rebuilt.head).ok, true);
});

// PR 2201 G2 L1: find copies only a plain line of its own into "links", so a member that closes its task in another
// form (a colon, lower case, two on one line) was told to write Refs, which would leave a finished task open.
test('a member that closes its task in a form find does not copy is told the plain line, and that line verifies', t => {
  const f = fixture(t);
  const one = f.branch('pr-1', { 'b.txt': 'b\n' }, undefined, 'fixes: #34');
  const { result, out } = built(f, [f.member(1, one, { links: ['Refs #40'] }), f.member(2, f.branch('pr-2', { 'c.txt': 'c\n' }))]);
  const [problem] = verifyTrain(f, out, result.head).problems;
  const step = /if #1 does finish #34, put "(Closes #34)" on a line of its own in #1's body and in its "links" in the manifest, then run this again; otherwise rebuild the train without #1/.exec(problem);
  assert.ok(step, problem);
  const value = read(out);
  value.members[0].links.push(step[1]);
  fs.writeFileSync(out, JSON.stringify(value));
  const after = verifyTrain(f, out, result.head);
  assert.equal(after.ok, true, after.problems.join('\n'));
});
