'use strict';
require('./toolkit-test-temp-guard.cjs');

// The shard timing run replaces its own pull request once that one conflicts with main. Each case runs the
// whole --open-pr command: git is real, on local repositories, and only GitHub's answers are faked.

const test = require('node:test');
const assert = require('node:assert/strict');
const { git } = require('./support/toolkit-local-bridge-fixture.cjs');
const { writeTestConfig } = require('./support/test-config-fixture.cjs');
const shards = require('../scripts/ci-test-shards.cjs');
const { FakeGitHub, PREFIX, commits, onOrigin, own, person, removeRepository, repository, run } = require('./support/shard-timing-github.cjs');

test.after(removeRepository);

test('a timing pull request that conflicts with main is closed with a plain comment and a fresh one opens from current main', () => {
  const fixture = repository();
  const github = new FakeGitHub({ pulls: [own()], headSha: '1'.repeat(40) });
  const { code, said, errors } = run(github, { fixture });
  assert.equal(errors, '');
  assert.equal(code, 0);
  assert.deepEqual(github.log.map(entry => entry[0]), ['push', 'close', 'open'], 'the fresh branch is on GitHub before the old one closes, and the old one is closed before the fresh one opens');
  const comment = github.log[1][2];
  assert.match(comment, /^Closed without merging: `\.github\/toolkit-tests\.json` changed on main after this was made, so it can no longer merge\./);
  assert.match(comment, /The fresh one from current main is on branch `toolkit\/shard-timings-1111111`\. .*Its branch is left in place\.$/);
  assert.match(said, /Closed #41: it conflicted with main\.\nOpened https:/);
  const [fresh] = github.openTimings();
  assert.match(fresh.body, /^Replaces #41, which could no longer merge\.$/m);
  git(fixture.repo, ['fetch', '--quiet', 'origin', fresh.headRefName]);
  assert.equal(git(fixture.repo, ['rev-parse', 'FETCH_HEAD~1']), git(fixture.repo, ['ls-remote', 'origin', 'refs/heads/main']).split('\t')[0], 'cut from current main');
  assert.equal(github.openTimings().length, 1);
});

test('the same measured run gets a new branch name, because the old branch stays', () => {
  const fixture = repository();
  const sha = '2'.repeat(40);
  git(fixture.upstream, ['push', 'origin', `HEAD:refs/heads/${PREFIX}2222222`]);
  const github = new FakeGitHub({ pulls: [own({ headRefName: `${PREFIX}2222222` })], headSha: sha });
  assert.equal(run(github, { fixture }).code, 0);
  assert.deepEqual(github.log.map(entry => entry[0]), ['push', 'close', 'open']);
  assert.equal(github.openTimings()[0].headRefName, `${PREFIX}2222222-2`);
  assert.deepEqual(onOrigin(fixture, sha), [`${PREFIX}2222222`, `${PREFIX}2222222-2`]);
  // The fresh one still merges, so the next run leaves it.
  assert.equal(run(github).code, 0);
  // Later it conflicts too, and is just as replaceable.
  github.openTimings()[0].mergeable = 'CONFLICTING';
  assert.equal(run(github, { fixture }).code, 0);
  assert.equal(github.openTimings()[0].headRefName, `${PREFIX}2222222-3`);
});

for (const [stage, closed] of [['pr create', true], ['pr close', false]]) {
  test(`a failed ${stage} fails the run loudly, and the next run leaves exactly one open`, () => {
    const fixture = repository();
    const digit = closed ? '3' : '4';
    let broken = true;
    const github = new FakeGitHub({ pulls: [own()], headSha: digit.repeat(40), fail: verb => (broken && verb === stage ? 'HTTP 502: bad gateway' : null) });
    const first = run(github, { fixture });
    assert.equal(first.code, 2);
    assert.match(first.errors, new RegExp(`${closed ? '#41 closed, but the' : 'the'} fresh pull request from branch ${PREFIX}${digit.repeat(7)} is not known to be open \\(gh pr failed: HTTP 502.*The next run checks, and opens one if it is missing`));
    assert.equal(github.openTimings().length, closed ? 0 : 1);
    broken = false;
    const second = run(github, { fixture });
    assert.equal(second.errors, '');
    assert.equal(second.code, 0);
    assert.deepEqual(github.openTimings().map(pull => pull.headRefName), [`${PREFIX}${digit.repeat(7)}-2`]);
    assert.equal(github.pulls.find(pull => pull.number === 41).state, 'CLOSED');
  });
}

test('a branch that cannot be published closes nothing', () => {
  const github = new FakeGitHub({ pulls: [own()], headSha: '5'.repeat(40), fail: verb => (verb === 'push' ? 'remote rejected' : null) });
  assert.equal(run(github, { fixture: repository() }).code, 2);
  assert.deepEqual(github.log, []);
  assert.equal(github.openTimings().length, 1);
});

test('a measured run whose pull request was closed by hand is not opened again', () => {
  const fixture = repository();
  git(fixture.upstream, ['push', 'origin', `HEAD:refs/heads/${PREFIX}6666666`]);
  const github = new FakeGitHub({ pulls: [own({ state: 'CLOSED', headRefName: `${PREFIX}6666666` })], headSha: '6'.repeat(40) });
  const { code, said, errors } = run(github, { fixture });
  assert.equal(code, 0);
  assert.match(said, /Branch toolkit\/shard-timings-6666666 already had its pull request; no new pull request/);
  assert.deepEqual(github.log, []);
});

test('with the App, the close and the new pull request use its token, and its name decides what is its own', t => {
  const fixture = repository();
  const token = ['example', 'publish', 'token'].join('-');
  const before = { TOOLKIT_SHARD_PUBLISH_TOKEN: process.env.TOOLKIT_SHARD_PUBLISH_TOKEN, APP_SLUG: process.env.APP_SLUG };
  t.after(() => { for (const [key, value] of Object.entries(before)) if (value === undefined) delete process.env[key]; else process.env[key] = value; });
  process.env.TOOLKIT_SHARD_PUBLISH_TOKEN = token;
  process.env.APP_SLUG = 'example-app';
  const bot = { author: { __typename: 'Bot', login: 'example-app' }, commits: commits('example-app[bot]') };
  const github = new FakeGitHub({ pulls: [own(bot)], headSha: '7'.repeat(40), fail: verb => (verb === 'api user' ? 'HTTP 403' : null) });
  assert.equal(run(github, { fixture }).errors, '');
  assert.deepEqual(github.did().slice(1), ['close 41', 'open 101']);
  assert.deepEqual(github.writers, [token, token]);
  // A person whose login is the App's name is not the App, and a run that was not told its name touches nothing.
  const person1 = new FakeGitHub({ pulls: [own({ ...bot, author: person('example-app') })] });
  assert.match(run(person1).said, /#41 left alone: example-app opened it/);
  delete process.env.APP_SLUG;
  const nameless = new FakeGitHub({ pulls: [own(bot)] });
  assert.match(run(nameless).said, /#41 left alone: this run cannot tell which account it opens pull requests with/);
  assert.deepEqual([...person1.log, ...nameless.log], []);
});

test('no answer yet on whether it can merge is asked again, then acted on', () => {
  const github = new FakeGitHub({ pulls: [own()], answers: { 41: ['UNKNOWN', 'UNKNOWN', 'CONFLICTING'] }, headSha: '8'.repeat(40) });
  assert.equal(run(github, { fixture: repository() }).code, 0);
  assert.deepEqual(github.waits, [15, 15]);
  assert.equal(github.pulls.find(pull => pull.number === 41).state, 'CLOSED');
  const clean = new FakeGitHub({ pulls: [own()], answers: { 41: ['UNKNOWN', 'MERGEABLE'] } });
  assert.match(run(clean).said, /#41 unchanged: it can still merge/);
  assert.deepEqual([clean.waits, clean.log], [[15], []]);
});

test('an old pull request that conflicts is closed even when current main needs no refresh, and the comment says so', () => {
  const fixture = repository();
  const times = Object.fromEntries(shards.SYSTEMS.map(system => [system, Object.fromEntries(shards.discoverTestFiles(fixture.upstream).map(file => [file, 5]))]));
  writeTestConfig(fixture.upstream, { durations_seconds: times });
  git(fixture.upstream, ['commit', '--quiet', '-am', 'timed']);
  git(fixture.upstream, ['push', 'origin', 'HEAD:main']);
  const github = new FakeGitHub({ pulls: [own()], headSha: '9'.repeat(40) });
  const { code, said, errors } = run(github, { fixture });
  git(fixture.upstream, ['revert', '--no-edit', 'HEAD']);
  git(fixture.upstream, ['push', 'origin', 'HEAD:main']);
  assert.equal(errors, '');
  assert.equal(code, 0);
  assert.deepEqual(github.did(), ['close 41']);
  assert.match(github.log[0][2], /No fresh one opens, because the shards on current main need no refresh now\./);
  assert.match(said, /Closed #41: it conflicted with main\.\nNo refresh trigger crossed on origin\/main; no pull request\./);
});

test('two of its own that both conflict are both closed, and one fresh one opens', () => {
  const github = new FakeGitHub({ pulls: [own(), own({ number: 42, headRefName: `${PREFIX}7654321` })], headSha: '1a'.repeat(20) });
  assert.equal(run(github, { fixture: repository() }).code, 0);
  assert.deepEqual(github.log.map(entry => entry[0]), ['push', 'close', 'close', 'open']);
  assert.match(github.openTimings()[0].body, /^Replaces #41, #42, which/m);
});
