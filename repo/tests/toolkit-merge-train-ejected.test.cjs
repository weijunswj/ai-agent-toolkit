'use strict';

// A pull request an open train ejected boards no train until it has a new commit (landing-route.cjs
// ejectedAt): `find` skips it at that head and says why, on the computer that ejected it and on any other,
// and goes on offering every other ready one. Red before: find offered it back to the train it had left.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const train = require('../scripts/toolkit-merge-train.cjs');
const { LoneLanding } = require('../scripts/toolkit-lone-landing.cjs');
const { LiveFacts } = require('../scripts/toolkit-merge-train-finder.cjs');
const { userStateDirectory } = require('../scripts/toolkit-user-state.cjs');
const { OwnAccount } = require('../../skills/github-program-reconciler/scripts/own-account.cjs');
const { ejectedAt, failedBoardings } = require('../../skills/github-program-reconciler/scripts/landing-route.cjs');
const { fixture, built } = require('./support/merge-train-fixture.cjs');
const { facts, running, sha } = require('./support/landing-facts.cjs');

const ONE = 'toolkit-train/one';
// A head whose first twelve characters differ from every other one here (sha() pads on the left).
const OTHER = 'b'.repeat(40);
const find = (f, live, ...named) => {
  const out = path.join(f.root, 'found.json');
  fs.rmSync(out, { force: true });
  const result = train.run(['find', '--out', out, '--live', live, ...(named.length ? ['--pr', named.join(',')] : [])], f.repo, f.opts);
  return { result, members: result.written ? JSON.parse(fs.readFileSync(out, 'utf8')).members.map(member => member.pr) : [] };
};
const amend = (file, change) => { const value = JSON.parse(fs.readFileSync(file, 'utf8')); change(value); fs.writeFileSync(file, JSON.stringify(value)); return file; };
const posted = (file, body, association = 'OWNER') => amend(file, value => { value.comments[50] = [{ body, user: { login: 'example-builder' }, author_association: association, created_at: '2026-12-17T00:02:00Z' }]; value.permissions = { 'example-builder': 'read' }; });
const skippedAt = (head, reason) => `#2: train #50 ejected it at its head ${head.slice(0, 12)} (${reason}): it boards no train until it has a new commit, or that train lands or closes`;

test('find skips a pull request an open train ejected at its head, here and on another computer, until it has a new commit or that train is gone', t => {
  const f = fixture(t);
  const heads = { 1: f.branch('pr-1', { 'b.txt': 'b\n' }), 2: f.branch('pr-2', { 'c.txt': 'c\n' }) };
  const first = built(f, [f.member(1, heads[1]), f.member(2, heads[2])]);
  const out = train.run(['eject', '--manifest', first.out, '--branch', ONE, '--pr', '2', '--reason', 'red CI', '--main', 'main'], f.repo, f.opts);
  assert.equal(out.ok, true, JSON.stringify(out));
  const live = (more = {}) => facts(f, { heads: { ...heads, 50: out.head, ...more }, ready: [2, 4], trains: [{ pr: 50, branch: ONE, members: [1] }], main: running });

  // The computer that ejected it, before anything is posted: named or not, #2 is left off and #4 still boards.
  for (const named of [[], [2, 4]]) {
    const { result, members } = find(f, live(), ...named);
    assert.deepEqual(members, [4]);
    assert.ok(result.skipped.includes(skippedAt(heads[2], 'red CI')), result.skipped.join('\n'));
  }
  // A new commit on it, with its own PASS, boards again, even there.
  assert.deepEqual(find(f, live({ 2: sha(22) })).members, [2, 4]);

  // Another computer reads it from the comment eject asks for; one from an account that cannot write here counts for nothing.
  fs.rmSync(path.join(userStateDirectory(f.opts.registryOptions), 'merge-train', 'boarding-failures.json'));
  assert.deepEqual(find(f, live()).members, [2, 4], 'control: nothing recorded or posted');
  assert.deepEqual(find(f, posted(live(), out.comment, 'NONE')).members, [2, 4]);
  const there = find(f, posted(live(), out.comment));
  assert.deepEqual(there.members, [4]);
  assert.ok(there.result.skipped.includes(skippedAt(heads[2], 'red CI')), there.result.skipped.join('\n'));
  assert.deepEqual(find(f, posted(live({ 2: sha(22) }), out.comment)).members, [2, 4]);
  // Once that train has landed or closed, it is offered again.
  assert.deepEqual(find(f, facts(f, { heads, ready: [2, 4] })).members, [2, 4]);

  // It still does not land alone beside that train, and the refusal names the same reason.
  const step = new LoneLanding({ cwd: f.repo, registryOptions: f.opts.registryOptions, facts: repository => new LiveFacts(posted(live(), out.comment), repository) });
  assert.match(step.merge('example/repo', 2), /^#2 does not land alone while that train is open: train #50 ejected it at its head [0-9a-f]{12} \(red CI\): it boards no train until it has a new commit, or that train lands or closes\. /);
});

test('a joiner dropped for a conflict is skipped at that head too, also from the ejected table in the train body', t => {
  const f = fixture(t);
  const heads = { 1: f.branch('pr-1', { 'b.txt': 'b\n' }), 2: f.branch('pr-2', { 'b.txt': 'other\n' }) };
  const first = built(f, [f.member(1, heads[1])]);
  const add = f.manifestFile({ join: { pr: 50, branch: ONE, head: first.result.head }, members: [f.member(2, heads[2])] }, 'add.json');
  assert.equal(train.run(['join', '--manifest', first.out, '--add', add, '--main', 'main', '--live', f.noTrains], f.repo, f.opts).ok, false);
  const live = (more = {}) => facts(f, { heads: { ...heads, 50: first.result.head, ...more }, ready: [2, 4], trains: [{ pr: 50, branch: ONE, members: [1] }], main: running });
  const dropped = find(f, live());
  assert.deepEqual(dropped.members, [4]);
  assert.ok(dropped.result.skipped.includes(skippedAt(heads[2], 'conflicts with the train')), dropped.result.skipped.join('\n'));

  // The train's own body, read on another computer.
  fs.rmSync(path.join(userStateDirectory(f.opts.registryOptions), 'merge-train', 'boarding-failures.json'));
  const body = train.body(train.checkManifest(JSON.parse(fs.readFileSync(first.out, 'utf8'))));
  const bodied = file => amend(file, value => { value.pulls.find(pull => pull.number === 50).body = body; });
  assert.deepEqual(find(f, bodied(live())).members, [4]);
  assert.deepEqual(find(f, bodied(live({ 2: sha(22) }))).members, [2, 4]);
});

test('the failed boardings of a train name each pull request, head and reason, and match only that head', () => {
  const account = OwnAccount.of('example-builder');
  const line = (body, login = 'example-builder') => ({ body, user: { login }, author_association: 'OWNER' });
  const failed = failedBoardings('', [line(`Ejected: #2 at ${sha(2).slice(0, 12)} (red CI (validate)); this train takes no more joiners.`), line(`Ejected: #3 at ${sha(3).slice(0, 12)} (x); no.`, 'someone')], account);
  assert.deepEqual(failed, [{ pr: 2, head: sha(2).slice(0, 12), reason: 'red CI (validate)' }]);
  assert.equal(ejectedAt(failed, 2, sha(2)), failed[0]);
  for (const [pr, head] of [[2, OTHER], [3, sha(2)], [2, ''], [2, null]]) assert.ok(!ejectedAt(failed, pr, head), `#${pr} at ${head}`);
  // A failure that names no head closes the train but holds no pull request back.
  const unnamed = failedBoardings('Ejected: #2 (red CI)\n');
  assert.equal(unnamed.length, 1);
  assert.ok(!ejectedAt(unnamed, 2, sha(2)));
});
