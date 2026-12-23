'use strict';

// #1030 (PR 2081 G2 L2, L3 and L5): the stowaway check keeps only open pull requests based on the default
// branch read with the open list, so that read must be exact. A --live file with no default_branch was
// taken as main, land never checked that the train pull request merges into the default branch, and the
// refuse-when-unsure paths had no tests. Red on the parent: the no-default_branch build and land went
// through, a train based on another branch landed and "main..x" read as a branch name. A default branch
// with "_" in it (dev_main) already read as one there; its case stays as a guard.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const hostile = require('./support/hostile-inputs.cjs');
const { plainRef } = require('../scripts/toolkit-merge-train-finder.cjs');
const { fixture, built, MEMBER_BODY } = require('./support/merge-train-fixture.cjs');
const { buildTrain, run, stackedPair } = require('./support/merge-train-carried.cjs');
const checkFacts = require('./support/check-facts.cjs');

// Open pull requests in find's --live format, each [number, head, base] (base undefined: the pull request
// carries none, null: base.ref is null), with `extra` keys; default_branch is set only when given.
function openOn(f, name, pulls, extra = {}) {
  const file = path.join(f.root, `${name}.json`);
  fs.writeFileSync(file, JSON.stringify({ viewer: 'example-builder', ...extra, pulls: pulls.map(([number, sha, base]) => ({
    number, draft: false, user: { login: 'example-builder' }, ...(base === undefined ? {} : { base: { ref: base } }), head: { sha, ref: `pr-${number}`, repo: { full_name: 'example/repo' } }, body: 'Change.\n',
  })) }));
  return file;
}

const said = (pr, head, holder) => `#${pr} is open and not on this train's manifest, but its head ${head.slice(0, 12)} is inside the train (#${holder}'s head holds it)`;
const unread = (command, why) => new RegExp(`^could not read the open pull requests to check for unlisted ones inside the train \\(${why}\\): ${command} again online$`);

test('the default-branch read: none in a --live file refuses; dev_main reads; anything but a plain branch name refuses', t => {
  const f = fixture(t);
  const { a1, a2, b } = stackedPair(f);

  // No default_branch: build refuses instead of taking main (#9 based on trunk would have been skipped).
  const none = buildTrain(f, [f.member(2, b)], { name: 'none', live: openOn(f, 'none', [[2, b, 'trunk'], [9, a2, 'trunk']]) });
  assert.equal(none.result.ok, false, JSON.stringify(none.result));
  assert.match(none.result.problems.join('\n'), unread('build', 'the --live file names no default_branch'));
  // find, which judges each pull request's base against it, refuses too.
  assert.throws(() => run(f, 'find', '--out', path.join(f.root, 'found-none.json'), '--live', path.join(f.root, 'none.json')), /the --live file names no default_branch/);
  assert.equal(fs.existsSync(path.join(f.root, 'found-none.json')), false);

  // "_" is a branch name character: on dev_main, #9 based on it refuses as a stowaway, #7 based on main does not.
  const devMain = buildTrain(f, [f.member(2, b)], { name: 'dev', live: openOn(f, 'dev', [[2, b, 'dev_main'], [7, a1, 'main'], [9, a2, 'dev_main']], { default_branch: 'dev_main' }) });
  assert.equal(devMain.result.ok, false);
  assert.deepEqual(devMain.result.problems.map(problem => problem.slice(0, said(9, a2, 2).length)), [said(9, a2, 2)]);

  // Not a plain branch name (null, empty, an option, a range): refused, though nothing else would stop the build.
  for (const [index, value] of [null, '', '-upload-pack', 'main..x', 'a b', 42].entries()) {
    const odd = buildTrain(f, [f.member(2, b)], { name: `odd-${index}`, live: openOn(f, `odd-${index}`, [[2, b, 'main']], { default_branch: value }) });
    assert.equal(odd.result.ok, false, `${JSON.stringify(value)}: ${JSON.stringify(odd.result)}`);
    assert.match(odd.result.problems.join('\n'), unread('build', `the default branch of example/repo read as ${JSON.stringify(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}, which is no branch name`));
  }
});

test('the plain-ref rule refuses every shared hostile input except the four names among them that Git takes as a branch', () => {
  const allowed = new Set(['name-yaml-number', 'name-yaml-boolean', 'name-letter-case', 'cyrillic-look-alike-in-text']); // "1.10", "True", "CI", and one letter of another script
  const passed = hostile.cases(hostile.FAMILIES).filter(item => plainRef(typeof item.build === 'function' ? item.build(5000) : item.text)).map(item => item.id);
  assert.deepEqual(passed.sort(), [...allowed].sort());
  for (const ref of ['main', 'dev_main', 'release/2.x', 'toolkit-train/one', '_main']) assert.equal(plainRef(ref), true, ref);
  for (const ref of [undefined, null, '', '.main', '/main', 'a..b', 'main^', 'main~1', 'main:x', 'a b']) assert.equal(plainRef(ref), false, String(ref));
});

test('an open pull request whose base cannot be read counts as a stowaway: it may be based on the default branch', t => {
  const f = fixture(t);
  const { a1, a2, b } = stackedPair(f);
  const unknown = buildTrain(f, [f.member(2, b)], { name: 'unknown', live: openOn(f, 'unknown', [[2, b, 'main'], [8, a1, null], [9, a2, undefined]], { default_branch: 'main' }) });
  assert.equal(unknown.result.ok, false);
  assert.deepEqual(unknown.result.problems.map(problem => problem.slice(0, 13)).sort(), ['#8 is open an', '#9 is open an']);
  assert.ok(unknown.result.problems.some(problem => problem.startsWith(said(9, a2, 2))), unknown.result.problems.join('\n'));
});

test('land refuses a train pull request that is not based on the default branch, or whose base cannot be read', t => {
  const f = fixture(t);
  const one = f.branch('pr-1', { 'b.txt': 'b\n' });
  const { result, out } = built(f, [f.member(1, one)]);
  assert.equal(result.ok, true, JSON.stringify(result));
  const live = path.join(f.root, 'land.json');
  const land = (base, extra = { default_branch: 'main' }) => {
    fs.writeFileSync(live, JSON.stringify({ ...extra, pulls: [], merge_states: { 50: 'clean' }, ...checkFacts.live(result.head, checkFacts.GREEN),
      50: { state: 'OPEN', head: result.head, body: MEMBER_BODY, ...(base === undefined ? {} : { base }) }, 1: { state: 'OPEN', head: one, body: MEMBER_BODY, base: 'main' } }));
    return run(f, 'land', '--manifest', out, '--pr', '50', '--head', result.head, '--main', 'main', '--live', live);
  };

  const ready = land('main');
  assert.equal(ready.ok, true, JSON.stringify(ready.problems));
  const elsewhere = land('toolkit-train/zero');
  assert.equal(elsewhere.ok, false);
  assert.deepEqual(elsewhere.problems, ['the train pull request #50 is based on toolkit-train/zero, not the default branch main: retarget it to main (gh pr edit 50 --base main), wait for its CI, then land']);
  assert.equal(elsewhere.merge, null);
  assert.deepEqual(land(undefined).problems, ['the train pull request #50 is based on a branch that could not be read, not the default branch main: retarget it to main (gh pr edit 50 --base main), wait for its CI, then land']);
  // On dev_main, a train based on main is the other branch.
  assert.match(land('main', { default_branch: 'dev_main' }).problems.join('\n'), /^the train pull request #50 is based on main, not the default branch dev_main: retarget it to dev_main/);
  // No default_branch in the --live file: land refuses rather than taking main.
  assert.match(land('main', {}).problems.join('\n'), unread('land', 'the --live file names no default_branch'));
});
