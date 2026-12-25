'use strict';
require('./toolkit-test-temp-guard.cjs');

// The shard timing run reads its open pull requests again right before it publishes anything, and a merge
// train that does not hold one is no reason to keep it. Whole --open-pr runs with real, local git.

const test = require('node:test');
const assert = require('node:assert/strict');
const { mergeTrainMembers } = require('../../skills/github-program-reconciler/scripts/issue-closure.cjs');
const { FakeGitHub, commits, onOrigin, own, removeRepository, repository, run, train } = require('./support/shard-timing-github.cjs');

test.after(removeRepository);

// A train that does not hold it changes nothing about it.
for (const [name, pulls] of [
  ['a train that ejected it', [own(), train(50, [7], { after: ['', '### Ejected', '', '| Member | Head | Why |', '| --- | --- | --- |', `| #41 | \`${'b'.repeat(40)}\` | conflicts with the train |`] })]],
  ['a train on a fork', [own(), train(50, [41], { isCrossRepository: true })]],
  ['a train that closed', [own(), train(50, [41], { state: 'CLOSED' })]],
  ['a train whose member number only starts the same', [own(), train(50, [411])]],
]) {
  test(`still replaced beside ${name}`, () => {
    const digit = { 'a train that ejected it': 'c', 'a train on a fork': 'd', 'a train that closed': 'e' }[name] || 'f';
    const github = new FakeGitHub({ pulls, headSha: digit.repeat(40) });
    assert.equal(run(github, { fixture: repository() }).code, 0);
    assert.deepEqual(github.log.map(entry => entry[0]), ['push', 'close', 'open']);
  });
}
test('the ejected row above is one the train reader leaves out', () => {
  assert.deepEqual(mergeTrainMembers(train(50, [7], { after: ['### Ejected', `| #41 | \`${'b'.repeat(40)}\` | x |`] }).body), [7]);
});

// The state is read again right before anything is published: this is what changed in between.
for (const [name, digit, change] of [
  ['a person pushed to it', '0a', github => { github.pulls[0].headRefOid = 'c'.repeat(40); github.pulls[0].commits = commits('teammate'); }],
  ['the run\'s account pushed another commit in place of the first', '0b', github => { github.pulls[0].headRefOid = 'c'.repeat(40); }],
  ['it boarded a train', '0c', github => { github.pulls.push(train(50, [41])); }],
  ['a second one opened', '0d', github => { github.pulls.push(own({ number: 42 })); }],
  ['a person closed it', '0e', github => { github.pulls[0].state = 'CLOSED'; }],
]) {
  test(`changed while the run worked, so nothing is touched: ${name}`, () => {
    let done = false;
    const github = new FakeGitHub({ pulls: [own()], headSha: digit.repeat(20), on: (verb, fake) => { if (verb === 'run download' && !done) { done = true; change(fake); } } });
    const { code, said } = run(github, { fixture: repository() });
    assert.equal(code, 0);
    assert.match(said, /pull requests changed while this run worked, so it changed nothing; the next run looks again/);
    assert.deepEqual(github.log, []);
    assert.deepEqual(onOrigin(repository(), digit.repeat(20)), []);
  });
}
test('one opened while the run worked stops a first one too, so there are never two', () => {
  const github = new FakeGitHub({ headSha: '0f'.repeat(20), on: (verb, fake) => { if (verb === 'run download' && !fake.pulls.length) fake.pulls.push(own({ mergeable: 'MERGEABLE' })); } });
  assert.match(run(github, { fixture: repository() }).said, /changed nothing/);
  assert.deepEqual(github.log, []);
});
