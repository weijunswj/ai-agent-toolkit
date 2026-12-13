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
