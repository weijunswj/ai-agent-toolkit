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
  const why = (target, at, quote, pr, head) => `commit ${head.slice(0, 12)} of #${pr}, ${at} ("${quote}"), closes ${target} when it reaches main (GitHub reads a closing word before a task number, across a line break too), but no member's Closes line names ${target}: reword that commit on #${pr}'s branch so no closing word comes right before the number (Refs ${target}), then board its new head once its review passes, or eject #${pr}`;
  const other = why('other/repo#9', 'line 3', 'and fixed other/repo#9', 3, three);
  const checked = verify(out);
  assert.equal(checked.ok, false);
  assert.deepEqual([...checked.problems].sort(), [
    // A quote over 160 characters is cut.
    why('#1808', 'lines 1-3', 'Governance items owed until read current, a yes stands for the same fix / #1808 row 132: items a shown governance table hands to the controller are saved per...', 1, one),
    why('#5', 'line 1', 'Resolves: example/repo#5', 3, three),
    other,
  ].sort(), checked.problems.join('\n'));
  // Once #1 and #3 close what their commits name, only the other repository's task is left: no member's link
  // line can close one there. #2's "Fixes #34" was never a problem, as #2 closes #34.
  const closing = JSON.parse(fs.readFileSync(out, 'utf8'));
  closing.members[0].links = ['Closes #1808', 'Refs #1546'];
  closing.members[2].links = ['Closes #5'];
  assert.deepEqual(verify(f.manifestFile(closing, 'closing.json')).problems, [other]);
});
