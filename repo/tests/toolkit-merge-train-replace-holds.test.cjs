'use strict';

// #1030 row 153: what the step that closes a replaced train refuses to close: a train the new one stacks on, a base that is
// neither the default branch nor another open train, anything but the open train of ours the rebuild named, and one whose
// member was left out with no reason. The close itself is tested in toolkit-merge-train-replace.test.cjs.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const train = require('../scripts/toolkit-merge-train.cjs');
const { built, fixture } = require('./support/merge-train-fixture.cjs');
const { bodyOf, Calls, ME, pull, read, rebuilt } = require('./support/merge-train-replace-fixture.cjs');

// Train #50 on toolkit-train/one holds #1 and #2, and #3 and #4 are ready. `make` runs build with `pulls` open;
// `closes` runs close-replaced for new train #60 and gives what it wrote.
function beside(t) {
  const f = fixture(t);
  const heads = Object.fromEntries([[1, 'b'], [2, 'c'], [3, 'g'], [4, 'h']].map(([number, name]) => [number, f.branch(`pr-${number}`, { [`${name}.txt`]: `${name}\n` })]));
  const first = built(f, [f.member(1, heads[1]), f.member(2, heads[2])]);
  const old = pull(50, 'toolkit-train/one', first.result.head, bodyOf(read(first.out)));
  const members = Object.entries(heads).map(([number, head]) => pull(Number(number), `pr-${number}`, head));
  let files = 0;
  const file = value => { const name = path.join(f.root, `beside-${files += 1}.json`); fs.writeFileSync(name, JSON.stringify(value)); return name; };
  const live = pulls => file({ default_branch: 'main', viewer: ME, pulls: [...members, ...pulls] });
  const make = (numbers, pulls, branch, ...args) => {
    const out = path.join(f.root, `${branch}.json`);
    const input = f.manifestFile({ members: numbers.map(number => f.member(number, heads[number])) }, `${branch}-in.json`);
    return { out, result: train.run(['build', '--manifest', input, '--branch', `toolkit-train/${branch}`, '--main', 'main', '--live', live(pulls), '--out', out, ...args], f.repo, f.opts) };
  };
  const opened = (number, branch, made, base = 'main') => pull(number, `toolkit-train/${branch}`, made.result.head, bodyOf(read(made.out)), { base: { ref: base } });
  const closes = (manifest, pulls, main = 'main') => {
    const calls = new Calls([...members, ...pulls]);
    const answer = train.run(['close-replaced', '--manifest', file(manifest), '--pr', '60', '--main', main, '--live', live(pulls)], f.repo, { ...f.opts, pullCalls: calls });
    return { answer, writes: calls.writes };
  };
  return { f, heads, old, make, opened, closes };
}
const refusedClose = ({ answer, writes }, expected) => {
  assert.equal(answer.closed, null, JSON.stringify(answer));
  assert.deepEqual(writes, []);
  assert.match(answer.problems.join('\n'), expected);
};

test('row 153: a train that stacks on the one it names, or on a train above it, replaces nothing', t => {
  const { f, old, make, opened, closes } = beside(t);
  const holds = /this train stacks on train #50, the one --replaces names, or on a train above it, so it holds that train's commits and replaces nothing: rebuild it on the default branch \(build --replaces 50 with no --onto/;
  const replaces = { pr: 50, branch: 'toolkit-train/one', head: old.head.sha };
  // Named at the build: refused there, and no branch or manifest is made.
  const direct = make([1, 2, 3], [old], 'direct', '--onto', old.head.sha, '--replaces', '50');
  assert.equal(direct.result.ok, false);
  assert.match(direct.result.problems.join('\n'), holds);
  assert.equal(fs.existsSync(direct.out), false);
  assert.equal(f.git('branch', '--list', 'toolkit-train/direct'), '');
  // Named in the manifest afterwards: the close judges the branch itself, wherever the pull request is based.
  const stacked = make([3], [old], 'two', '--onto', old.head.sha);
  assert.equal(stacked.result.ok, true, JSON.stringify(stacked.result));
  refusedClose(closes({ ...read(stacked.out), replaces }, [old, opened(60, 'two', stacked)]), holds);

  // Train #55 stacks on #50, and the new one on #55.
  const above = opened(55, 'two', stacked, 'toolkit-train/one');
  assert.match(make([1, 2, 4], [old, above], 'over', '--onto', above.head.sha, '--replaces', '50').result.problems.join('\n'), holds);
  const third = make([4], [old, above], 'three', '--onto', above.head.sha);
  assert.equal(third.result.ok, true, JSON.stringify(third.result));
  const named = { ...read(third.out), replaces };
  refusedClose(closes(named, [old, above, opened(60, 'three', third)]), holds);
  refusedClose(closes(named, [old, above, opened(60, 'three', third, 'toolkit-train/two')]), /#60 is based on toolkit-train\/two, the branch of train #55, which stacks on the train it replaces/);
  // #50 took a joiner since, so the new train does not hold its head, only the commits before it.
  const joining = f.manifestFile({ join: { pr: 50, branch: 'toolkit-train/one', head: old.head.sha }, members: [f.member(3, f.git('rev-parse', 'pr-3'))] }, 'add.json');
  const joined = train.run(['join', '--manifest', path.join(f.root, 'boarded.json'), '--add', joining, '--main', 'main', '--live', f.noTrains], f.repo, f.opts);
  assert.equal(joined.ok, true, JSON.stringify(joined));
  const grown = pull(50, 'toolkit-train/one', joined.head, bodyOf(read(path.join(f.root, 'boarded.json'))));
  refusedClose(closes({ ...named, replaces: { ...replaces, head: joined.head } }, [grown, opened(60, 'three', third)]), holds);
});

test('row 153: the new train is based on the default branch or on a train that is not the old one\'s', t => {
  const { f, old, make, opened, closes } = beside(t);
  const again = make([1, 2], [old], 'one-r2', '--replaces', '50');
  assert.equal(again.result.ok, true, JSON.stringify(again.result));
  refusedClose(closes(read(again.out), [old, opened(60, 'one-r2', again, 'release')]), /#60 is based on release, which is neither main nor the branch of an open train: change its base first \(gh pr edit 60 --base main\)/);
  // A main that holds the open train is not the default branch.
  refusedClose(closes(read(again.out), [old, opened(60, 'one-r2', again)], 'toolkit-train/one'), /--main holds train #50's head [0-9a-f]{12}, though that train is open/);

  // Rebuilt to stack on another open train: build prints its pull request lines, and the old one is closed.
  const other = make([3], [old], 'other', '--separate', 'its own change');
  assert.equal(other.result.ok, true, JSON.stringify(other.result));
  const tip = opened(70, 'other', other);
  const over = make([1, 2], [old, tip], 'one-r3', '--onto', tip.head.sha, '--replaces', '50');
  assert.equal(over.result.ok, true, JSON.stringify(over.result));
  assert.match(over.result.steps.join('\n'), /open its pull request as below, then close train #50[^]*\nopen this train's pull request against train #70's branch, not main: gh pr create --head toolkit-train\/one-r3 --base toolkit-train\/other /);
  const { answer, writes } = closes(read(over.out), [old, tip, opened(60, 'one-r3', over, 'toolkit-train/other')]);
  assert.equal(answer.ok, true, JSON.stringify(answer));
  assert.deepEqual(writes.map(([what, number]) => [what, number]), [['comment', 50], ['close', 50]]);
  assert.equal(f.git('rev-parse', 'toolkit-train/one'), old.head.sha);
});

test('row 153: it closes nothing but the open train of ours that the rebuild named', t => {
  const { f, one, open, manifest, refuses, swap } = rebuilt(t);
  const { replaces } = manifest;
  refuses({ manifest: { replaces: undefined } }, /names no train this one replaces/);
  // A member, named by an edited manifest: a plain pull request is no train.
  refuses({ manifest: { replaces: { pr: 1, branch: 'pr-1', head: one } } }, /#1 is no open train pull request example-builder opened here/);
  // A member whose own body holds a train table is a member all the same.
  refuses({ manifest: { replaces: { pr: 1, branch: 'pr-1', head: one } }, pulls: swap(1, { body: open[2].body }) }, /#1 is a member of train #\d+, and a member is never closed/);
  refuses({ pr: 50 }, /--pr names #50, the train being replaced/);
  refuses({ pulls: swap(50, { user: { login: 'someone-else' } }) }, /#50 is no open train pull request example-builder opened here/);
  refuses({ pulls: swap(50, { user: { login: 'helper[bot]', type: 'Bot' } }) }, /#50 is no open train pull request example-builder opened here/);
  // The old train took a joiner since: its head is not the one the rebuild replaced.
  refuses({ pulls: swap(50, { head: { ...open[2].head, sha: 'c'.repeat(40) } }) }, /train #50 moved from [0-9a-f]{12} to cccccccccccc since this train was built/);
  refuses({ manifest: { replaces: { ...replaces, branch: 'toolkit-train/other' } } }, /#50 is on toolkit-train\/one, not toolkit-train\/other/);
  // The new train is not open yet, is a draft, is someone else's, sits on the old branch, or is not here.
  refuses({ pulls: open.filter(entry => entry.number !== 60) }, /the new train pull request #60 is not open here: open it first/);
  refuses({ pulls: swap(60, { draft: true }) }, /#60 is a draft/);
  refuses({ pulls: swap(60, { user: { login: 'someone-else' } }) }, /#60 is no open train pull request example-builder opened here/);
  refuses({ pulls: swap(60, { base: { ref: 'toolkit-train/one' } }) }, /#60 is based on toolkit-train\/one, the branch of the train it replaces/);
  refuses({ pulls: swap(60, { head: { ...open[3].head, sha: 'd'.repeat(40) } }) }, /#60's head dddddddddddd is not here: git fetch origin toolkit-train\/one-r2/);
  // Its branch holds a commit the manifest does not describe.
  f.git('switch', '--quiet', '-c', 'edited', 'toolkit-train/one-r2');
  f.write('extra.txt', 'extra\n');
  f.git('add', 'extra.txt');
  f.git('commit', '--quiet', '-m', 'by hand');
  const edited = f.git('rev-parse', 'HEAD');
  f.git('switch', '--quiet', 'main');
  refuses({ pulls: swap(60, { head: { ...open[3].head, sha: edited } }) }, /#60 at [0-9a-f]{12} does not verify as the train this manifest describes/);
  assert.throws(() => train.run(['close-replaced', '--manifest', f.manifestFile(manifest, 'm.json'), '--pr', '60', '--live', f.noTrains], f.repo, f.opts), /it reads GitHub itself: drop --live/);
});

test('row 153: a member the new train leaves out holds the close until its reason is recorded', t => {
  const { two, manifest, open, close, refuses, swap } = rebuilt(t, rows => rows.slice(0, 1));
  refuses({}, new RegExp(`#2 is on train #50 but not on #60, and nothing says why: board it, or add \\{ "pr": 2, "head": "${two}", "reason": "<why it was left out>" \\} to "ejected"`));
  // Taken off the old body's table, it is still on the old branch.
  refuses({ pulls: swap(50, { body: open[2].body.split('\n').filter(line => !line.startsWith('| #2 |')).join('\n') }) }, /#2 is on train #50 but not on #60/);
  const told = close({ manifest: { ejected: [...(manifest.ejected || []), { pr: 2, head: two, reason: 'its checks are red' }] } });
  assert.equal(told.result.ok, true, JSON.stringify(told.result));
  assert.match(told.writes[0][2], /On train #60: #1 at [0-9a-f]{12}\.\nLeft out: #2 \(its checks are red\)\.$/);
  // The new pull request's table still has to show what boarded.
  refuses({ pulls: swap(60, { body: open[3].body.replace('| #1 |', '| #9 |') }) }, /#60's body does not list #1 at [0-9a-f]{12}, where this train boarded it/);
});
