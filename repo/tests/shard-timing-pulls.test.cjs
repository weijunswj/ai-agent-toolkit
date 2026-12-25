'use strict';
require('./toolkit-test-temp-guard.cjs');

// Which open shard timing pull requests the run leaves as they are, and what it says about each. Whole
// --open-pr runs in which no git command may run at all, since nothing may be published.

const test = require('node:test');
const assert = require('node:assert/strict');
const { FILE, FakeGitHub, ME, PREFIX, commits, files, other, own, person, run, train } = require('./support/shard-timing-github.cjs');

// What the run must leave, by the place in the code that would otherwise act on it. Each row is the run's
// own conflicting pull request with one thing different; `says` is what the output must name.
const LEFT = [
  // Who opened it, and what it holds.
  ['another person opened it', { pulls: [own({ author: person('teammate') })] }, /#41 left alone: teammate opened it.*; it conflicts with main, so merge or close it by hand/],
  ['another bot with the same name', { pulls: [own({ author: { __typename: 'Bot', login: ME } })] }, /#41 left alone: example-owner\[bot\] opened it/],
  ['its account is gone', { pulls: [own({ author: null })] }, /#41 left alone: an unknown account opened it/],
  ['a person pushed a second commit', { pulls: [own({ commits: commits(ME, ME, 2) })] }, /#41 left alone: somebody else changed its commits/],
  ['a person amended its one commit', { pulls: [own({ commits: commits(ME, 'teammate') })] }, /somebody else changed its commits/],
  ['its commit belongs to no known account', { pulls: [own({ commits: { totalCount: 1, nodes: [{ commit: { author: { user: null }, committer: { user: null } } }] } })] }, /somebody else changed its commits/],
  ['it holds a second file', { pulls: [own({ files: files(FILE, 2) })] }, /it changes more than \.github\/toolkit-tests\.json/],
  ['it holds one other file', { pulls: [own({ files: files('package.json') })] }, /it changes more than/],
  ['its files were not read', { pulls: [own({ files: null })] }, /it changes more than/],
  ['a person edited its text', { pulls: [own({ lastEditedAt: '2026-12-24T10:00:00Z', editor: person('teammate') })] }, /somebody edited its title or text/],
  ['a deleted account edited its text', { pulls: [own({ lastEditedAt: '2026-12-24T10:00:00Z' })] }, /somebody edited its title or text/],
  ['a person gave it another title', { pulls: [own({ title: 'Hold: shard timings' })] }, /somebody edited its title or text/],
  ['a person made it a draft', { pulls: [own({ isDraft: true })] }, /somebody made it a draft/],
  ['a person pointed it at another branch', { pulls: [own({ baseRefName: 'release' })] }, /#41 left alone: it targets release, not main/],
  ['a person used the branch prefix for their own branch', { pulls: [own({ headRefName: `${PREFIX}mine` })] }, /its branch name is not one this run makes/],
  ['a longer commit in the branch name', { pulls: [own({ headRefName: `${PREFIX}12345678` })] }, /its branch name is not one this run makes/],
  ['a fork has a branch of the same name', { pulls: [own({ isCrossRepository: true })] }, /its branch is in another repository/],
  // Merge trains.
  ['it boarded a merge train', { pulls: [own(), train(50, [41])] }, /#41 left alone: it is aboard merge train #50; it conflicts with main/],
  ['it boarded the second of two trains, behind another member', { pulls: [own(), train(50, [7]), train(51, [8, 41])] }, /aboard merge train #51/],
  ['it boarded a train stacked on another train', { pulls: [own(), train(50, [7]), train(51, [41], { baseRefName: 'toolkit/merge-train-50' })] }, /aboard merge train #51/],
  ['it boarded while GitHub still works out the answer', { pulls: [own({ mergeable: 'UNKNOWN' }), train(50, [41])] }, /aboard merge train #50/],
  // GitHub's answer.
  ['it can still merge', { pulls: [own({ mergeable: 'MERGEABLE' })] }, /#41 unchanged: it can still merge/],
  ['GitHub never answers', { pulls: [own({ mergeable: 'UNKNOWN' })] }, /#41 unchanged: GitHub has not said yet whether it can merge, so nothing was changed; the next run asks again/],
  ['GitHub gives a word this run does not know', { pulls: [own({ mergeable: 'RECALCULATING' })] }, /GitHub has not said yet/],
  ['GitHub gives no word at all', { pulls: [own({ mergeable: null })] }, /GitHub has not said yet/],
  ['a person changes it while the run waits', { pulls: [own({ mergeable: 'UNKNOWN' })], change: pull => { pull.isDraft = true; } }, /somebody made it a draft/],
  ['it merges while the run waits', { pulls: [own({ mergeable: 'UNKNOWN' })], change: pull => { pull.state = 'MERGED'; pull.mergeable = 'CONFLICTING'; } }, /#41 left alone: it is no longer open\.$/m],
  // A second one open.
  ['a second one that can still merge', { pulls: [own(), own({ number: 42, headRefName: `${PREFIX}7654321`, mergeable: 'MERGEABLE' })] }, /already open \(#41, #42\)[\s\S]*#41 unchanged: it conflicts with main[\s\S]*#42 unchanged: it can still merge/],
  ['a second one a person changed', { pulls: [own(), own({ number: 42, headRefName: `${PREFIX}7654321`, isDraft: true })] }, /#42 left alone: somebody made it a draft/],
  ['a second one with no answer yet', { pulls: [own({ number: 42, headRefName: `${PREFIX}7654321`, mergeable: 'UNKNOWN' }), own()] }, /#42 unchanged: GitHub has not said yet/],
];
for (const [name, { pulls, change }, says] of LEFT) {
  test(`left as it is, with the reason: ${name}`, () => {
    const github = new FakeGitHub({ pulls });
    const { code, said, errors } = run(github, { wait: () => change && change(pulls[0]) });
    assert.equal(errors, '');
    assert.equal(code, 0);
    assert.match(said, says);
    assert.match(said, /A shard timing pull request is already open/);
    assert.deepEqual(github.log, []);
    assert.ok(github.waits.length <= 7, 'the waiting is bounded');
  });
}

for (const [name, fail] of [
  ['the list of open pull requests', verb => (verb === 'pr list' ? 'HTTP 502' : null)],
  ['the pull request itself', verb => (verb === 'api graphql' ? 'HTTP 502' : null)],
  ['the signed-in account', verb => (verb === 'api user' ? 'HTTP 502' : null)],
]) {
  test(`a failed read of ${name} fails the run and changes nothing`, () => {
    const github = new FakeGitHub({ pulls: [own()], fail });
    const { code, errors } = run(github);
    assert.equal(code, 2);
    assert.match(errors, /Shard timing refresh could not run: gh .* failed: HTTP 502/);
    assert.deepEqual(github.log, []);
  });
}
test('a read GitHub answers with nothing, or a list that may be cut short, fails the run and changes nothing', () => {
  const gone = new FakeGitHub({ pulls: [own()], on: (verb, github) => { if (verb === 'api graphql') github.pulls = []; } });
  const long = new FakeGitHub({ pulls: Array.from({ length: 1000 }, (_, index) => other(index + 100)) });
  assert.match(run(gone).errors, /no readable answer for pull request #41/);
  assert.match(run(long).errors, /1000 or more pull requests are open/);
  assert.deepEqual([...gone.log, ...long.log], []);
});

test('one left alone still fails the run once it has been open over 7 days', () => {
  const github = new FakeGitHub({ pulls: [own({ isDraft: true, createdAt: '2026-12-17T11:00:00Z' })] });
  const { code, errors } = run(github);
  assert.equal(code, 1);
  assert.match(errors, /open over 7 days: #41 \(open since 2026-12-17\)/);
});
