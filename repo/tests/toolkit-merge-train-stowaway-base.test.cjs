'use strict';

// #1030 (PR 1821 G2 L6): GitHub marks an open pull request merged when a train lands only if it is based
// on the branch the train lands on, so the stowaway check keeps only pull requests based on the
// repository's default branch, read with the open list (GitHub's default_branch), never derived from
// --main, which may be a SHA or a local name. Red on the parent: build refused a pull request based on
// another branch (it never lands with the train).
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const trainScript = require('../scripts/toolkit-merge-train.cjs');
const { fixture, built } = require('./support/merge-train-fixture.cjs');
const { buildTrain, run, stackedPair } = require('./support/merge-train-carried.cjs');

// Open pull requests in find's --live format, each [number, head, base], with the default branch GitHub names.
function openOn(f, name, defaultBranch, pulls) {
  const file = path.join(f.root, `${name}.json`);
  fs.writeFileSync(file, JSON.stringify({ default_branch: defaultBranch, viewer: 'example-builder', pulls: pulls.map(([number, sha, base]) => ({
    number, draft: false, user: { login: 'example-builder' }, base: { ref: base }, head: { sha, ref: `pr-${number}`, repo: { full_name: 'example/repo' } }, body: 'Change.\n',
  })) }));
  return file;
}

const said = (pr, head, holder) => `#${pr} is open and not on this train's manifest, but its head ${head.slice(0, 12)} is inside the train (#${holder}'s head holds it)`;

test('build and join count as stowaways only open pull requests based on the default branch GitHub names', t => {
  const f = fixture(t);
  const { a1, a2, b } = stackedPair(f);
  const mainSha = f.git('rev-parse', 'main');

  // GitHub's default branch is "trunk" here (this clone calls it main): #7 based on main stays open when
  // the train lands, #9 based on trunk would be marked merged. Only #9 refuses.
  const trunk = buildTrain(f, [f.member(2, b)], { name: 'trunk', live: openOn(f, 'trunk', 'trunk', [[2, b, 'trunk'], [7, a1, 'main'], [9, a2, 'trunk']]) });
  assert.equal(trunk.result.ok, false);
  assert.equal(trunk.result.problems.length, 1, trunk.result.problems.join('\n'));
  assert.ok(trunk.result.problems[0].startsWith(said(9, a2, 2)), trunk.result.problems[0]);

  // --main as a SHA: a pull request based on the default branch still refuses (a filter on --main would let it through).
  const bySha = run(f, 'build', '--manifest', f.manifestFile({ members: [f.member(2, b)] }, 'sha-in.json'), '--branch', 'toolkit-train/sha', '--main', mainSha,
    '--live', openOn(f, 'sha', 'main', [[2, b, 'main'], [9, a2, 'main']]));
  assert.equal(bySha.ok, false);
  assert.ok(bySha.problems[0].startsWith(said(9, a2, 2)), bySha.problems.join('\n'));

  // Based on another branch only, it boards nothing and holds nothing: the train builds.
  const other = buildTrain(f, [f.member(2, b)], { name: 'other', live: openOn(f, 'other', 'main', [[2, b, 'main'], [7, a1, 'feature/x'], [9, a2, 'pr-1']]) });
  assert.equal(other.result.ok, true, JSON.stringify(other.result));

  // join: a joiner holding a pull request based on another branch joins; one based on main refuses.
  const one = f.branch('pr-5', { 'x.txt': 'x\n' });
  const first = built(f, [f.member(5, one)]);
  const add = f.manifestFile({ join: { pr: 50, branch: 'toolkit-train/one', head: first.result.head }, members: [f.member(2, b)] }, 'add.json');
  const held = run(f, 'join', '--manifest', first.out, '--add', add, '--main', 'main', '--live', openOn(f, 'join-main', 'main', [[50, first.result.head, 'main'], [2, b, 'main'], [9, a2, 'main']]));
  assert.equal(held.ok, false);
  assert.match(held.problems.join('\n'), new RegExp(`#9 is open and not on this train's manifest, but its head ${a2.slice(0, 12)} is inside the train`));
  const joined = run(f, 'join', '--manifest', first.out, '--add', add, '--main', 'main', '--live', openOn(f, 'join-other', 'main', [[50, first.result.head, 'main'], [2, b, 'main'], [9, a2, 'feature/x']]));
  assert.equal(joined.ok, true, JSON.stringify(joined));
  assert.deepEqual(joined.joined, [2]);
});

// #1030 row 116: on 18 Dec 2026 commit c6c0524 of PR 2186 ended its subject with "the same fix" and began its
// body with "#1808 row 132"; GitHub closed #1808 when train PR 2195 landed, though PR 2186 only said Refs #1808.
test('verify refuses a commit whose closing word names a task no member closes, naming the commit, member and lines', t => {
  const f = fixture(t);
  const incident = 'Governance items owed until read current, a yes stands for the same fix\n\n#1808 row 132: items a shown governance table hands to the controller are saved per repository.\n\n#1546 row 159: a table shown unchanged is one line.';
  const one = f.branch('pr-1', { 'b.txt': 'b\n' }, undefined, incident);
  const two = f.branch('pr-2', { 'c.txt': 'c\n' }, undefined, 'Fixes #34 and the README');
  const three = f.branch('pr-3', { 'd.txt': 'd\n' }, undefined, 'Resolves: example/repo#5\n\nand fixed other/repo#9');
  const members = [f.member(1, one, { links: ['Refs #1808', 'Refs #1546'] }), f.member(2, two, { links: ['Closes #34'] }), f.member(3, three, { links: ['Refs #5'] })];
  const { result, out } = built(f, members);
  assert.equal(result.ok, true, JSON.stringify(result));
  const verify = manifest => trainScript.run(['verify', '--manifest', manifest, '--head', result.head, '--main', 'main'], f.repo, f.opts);
  const why = (target, at, quote, pr, head) => new RegExp(`^commit ${head.slice(0, 12)} of #${pr}, ${at} \\("${quote}"\\), closes ${target} when it reaches main `);
  const named = (problems, expected) => {
    assert.equal(problems.length, expected.length, problems.join('\n'));
    for (const pattern of expected) assert.equal(problems.filter(problem => pattern.test(problem)).length, 1, `${pattern}\n${problems.join('\n')}`);
  };
  const other = why('other/repo#9', 'line 3', 'and fixed other/repo#9', 3, three);
  const checked = verify(out);
  assert.equal(checked.ok, false);
  named(checked.problems, [
    // A quote over 160 characters is cut.
    why('#1808', 'lines 1-3', 'Governance items owed until read current, a yes stands for the same fix / #1808 row 132: items a shown governance table hands to the controller are saved per\\.\\.\\.', 1, one),
    why('#5', 'line 1', 'Resolves: example/repo#5', 3, three),
    other,
  ]);
  // Once #1 and #3 close what their commits name, only the other repository's task is left: no member's link
  // line can close one there. #2's "Fixes #34" was never a problem, as #2 closes #34.
  const closing = JSON.parse(fs.readFileSync(out, 'utf8'));
  closing.members[0].links = ['Closes #1808', 'Refs #1546'];
  closing.members[2].links = ['Closes #5'];
  named(verify(f.manifestFile(closing, 'closing.json')).problems, [other]);
});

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
