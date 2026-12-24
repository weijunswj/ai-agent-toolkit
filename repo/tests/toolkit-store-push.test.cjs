'use strict';

// What each failed fetch or push of the evidence store means (toolkit-store-push.cjs), and the time a
// store command may take. The first tables use Git's and GitHub's own words; BREAKS holds inputs made
// to be taken for something they are not. The last test reads real Git's words, so a Git that words a
// lost race another way fails here.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { spawnSync } = require('node:child_process');
const { StoreBudget, readFailure } = require('../scripts/toolkit-store-push.cjs');
const { PLANTED, git, commitIn, world } = require('./support/toolkit-store-world.cjs');

const rejected = (why, err = '') => ({ out: `To https://github.com/owner/store.git\n!\tabc:refs/heads/main\t[remote rejected] (${why})\nDone\n`, err });
const local = why => ({ out: `To https://github.com/owner/store.git\n!\tabc:refs/heads/main\t[rejected] (${why})\nDone\n`, err: 'error: failed to push some refs to \'https://github.com/owner/store.git\'\n' });
const http = (code, said = '') => ({ err: `${said}fatal: unable to access 'https://github.com/owner/store.git/': The requested URL returned error: ${code}\n` });

test('each failure is a lost race, an unreachable store, a refusal or unsure', () => {
  const rows = [
    [local('fetch first'), 'moved'],
    [local('non-fast-forward'), 'moved'],
    [rejected('incorrect old value provided'), 'moved'],
    [rejected('cannot lock ref \'refs/heads/main\': is at 1111111111111111111111111111111111111111 but expected 2222222222222222222222222222222222222222'), 'moved'],
    [{ timedOut: true }, 'unreachable'],
    [{ err: 'fatal: unable to access \'https://github.com/owner/store.git/\': Could not resolve host: github.com\n' }, 'unreachable'],
    [{ err: 'error: RPC failed; curl 56 Recv failure: Connection was reset\nfatal: the remote end hung up unexpectedly\n' }, 'unreachable'],
    [http(429), 'unreachable'], [http(503), 'unreachable'],
    [rejected('push declined due to repository rule violations'), 'refused'],
    [rejected('protected branch hook declined'), 'refused'],
    [rejected('pre-receive hook declined'), 'refused'],
    [http(401), 'refused'], [http(403), 'refused'], [http(404), 'refused'],
    [{ err: 'git@github.com: Permission denied (publickey).\nfatal: Could not read from remote repository.\n' }, 'refused'],
    [{ err: 'Host key verification failed.\nfatal: Could not read from remote repository.\n' }, 'refused'],
    [rejected('failed to update ref'), 'unsure'],
    [rejected('Internal Server Error'), 'unsure'],
    [{ err: 'fatal: could not read Username for \'https://github.com\': terminal prompts disabled\n' }, 'unsure'],
    [{ err: 'fatal: something new\n' }, 'unsure'],
    [{}, 'unsure'],
  ];
  for (const [failure, kind] of rows) assert.equal(readFailure(failure).kind, kind, JSON.stringify(failure));
  // Only an answer about the push itself proves it did not land.
  for (const [failure, kind] of rows) assert.equal(readFailure(failure).doubt, ['unreachable', 'unsure'].includes(kind), JSON.stringify(failure));
});

// Each place that lets a failure through as something, with inputs that meet its first look and must
// still be read as the right kind: plain, a second reason behind it, a second one beside it, a read
// that failed. Main has no such reading: it tried every one of them four times and called each "the
// push to the store failed 4 times", so all 24 were wrong there.
const BREAKS = {
  'taken for a lost race': [
    ['a rule that starts with the same words', rejected('non-fast-forward updates are blocked by rule 12'), 'refused'],
    ['a refusal behind a lost race', { out: `${local('fetch first').out}${rejected('push declined due to repository rule violations').out}` }, 'refused'],
    ['another branch in the way, not a moved one', rejected('cannot lock ref \'refs/heads/main\': \'refs/heads/main/x\' exists; cannot create \'refs/heads/main\''), 'refused'],
    ['a time-out after the words were printed', { ...local('fetch first'), timedOut: true }, 'unreachable'],
  ],
  'taken for a passing fault': [
    ['a policy, not an internal error', rejected('internal policy forbids this push'), 'refused'],
    ['a rule behind a passing fault', { out: `${rejected('failed to update ref').out}${rejected('protected branch hook declined').out}` }, 'refused'],
    ['a lost race beside a passing fault', { out: `${local('fetch first').out}${rejected('failed to update ref').out}` }, 'unsure'],
    ['no words at all', { out: '', err: '\n\n' }, 'unsure'],
  ],
  'taken for a refusal': [
    ['too many requests, answered with 403', http(403, 'remote: You have exceeded a secondary rate limit.\n'), 'unreachable'],
    ['a server fault', http(500, 'remote: Internal Server Error\n'), 'unreachable'],
    ['a request to come back later', http(408), 'unreachable'],
    ['a time-out while a refusal was read', { ...http(403), timedOut: true }, 'unreachable'],
  ],
  'taken for a network fault': [
    ['a push over the size limit', { err: 'error: RPC failed; HTTP 413 curl 22 The requested URL returned error: 413\nfatal: the remote end hung up unexpectedly\n' }, 'refused'],
    ['a refused key before the line hangs up', { err: 'ERROR: Permission to owner/store.git denied to someone.\nfatal: the remote end hung up unexpectedly\n' }, 'refused'],
    ['a request the store turns down', { err: 'error: RPC failed; HTTP 422 curl 22 The requested URL returned error: 422\n' }, 'refused'],
    ['a certificate Git does not trust', { err: 'fatal: unable to access \'https://github.com/owner/store.git/\': SSL certificate problem: self-signed certificate\n' }, 'unsure'],
  ],
};

test('BREAKS: a failure made to look like another is still read as itself', () => {
  for (const [place, inputs] of Object.entries(BREAKS)) {
    for (const [label, failure, kind] of inputs) assert.equal(readFailure(failure).kind, kind, `${place}: ${label}`);
  }
});

test('BREAKS: a printed reason never holds an address, a secret or a line break, and always says something', () => {
  const secret = 'hunter2-not-real';
  const rows = [
    ['an address with a sign-in', `fatal: bad answer from https://someone:${secret}@github.com/owner/store.git/`, 'fatal: bad answer from <address>'],
    ['an address with no scheme', `fatal: bad answer from someone:${secret}@github.com/owner`, 'fatal: bad answer from <address>'],
    ['a token on its own', `fatal: bad token ${PLANTED}`, 'its words are left out: they may hold a secret'],
    ['a token across the cut', `fatal: ${'x'.repeat(180)} ${PLANTED}`, 'its words are left out: they may hold a secret'],
    ['terminal codes', 'fatal: \x1b[31mred\x07 words', 'fatal: [31mred words'],
    ['no words', '', 'Git gave no reason'],
  ];
  for (const [label, err, said] of rows) assert.equal(readFailure({ err }).reason, said, label);
  const rule = readFailure(rejected('push declined due to repository rule violations', `remote: error: GH013: Repository rule violations found.\nremote: Review all repository rules at https://github.com/owner/store/rules\nremote: - Cannot push ${PLANTED}\n`));
  assert.equal(rule.reason, 'push declined due to repository rule violations; error: GH013: Repository rule violations found.; its words are left out: they may hold a secret');
});

test('the time limit: random growing waits that never pass it, and network calls that end near it', () => {
  let now = 1000;
  const waits = [];
  const budget = (random, limitMs = 300000) => new StoreBudget({ limitMs, clock: () => now, sleep: ms => { waits.push(ms); now += ms; }, random });
  const low = budget(() => 0);
  const high = budget(() => 0.999);
  for (let tries = 1; tries <= 6; tries += 1) assert.ok(low.wait(tries) && high.wait(tries));
  assert.deepEqual(waits.filter((_, index) => index % 2 === 0), Array(6).fill(200), 'never less than 200 ms');
  assert.deepEqual(waits.filter((_, index) => index % 2 === 1), [1199, 2198, 4196, 8192, 8192, 8192], 'doubling, at most about 8 seconds');
  now = 0;
  const last = budget(() => 0.5);
  now = 299500;
  waits.length = 0;
  assert.equal(last.wait(1), false, 'a wait that would pass the limit is not begun');
  assert.deepEqual(waits, []);
  assert.equal(last.network(180000), 60000, 'a call that starts late still gets a minute');
  now = 0;
  assert.equal(last.network(180000), 180000);
  now = 200000;
  assert.equal(last.network(180000), 100000, 'a call never outlives the limit by more than a minute');
});

test('real Git\'s words: a moved branch, a branch that moves during the push, and a hook that declines', { skip: process.platform === 'win32' && !fs.existsSync('C:/Program Files/Git/bin/sh.exe') && 'needs the shell Git runs hooks with' }, t => {
  const w = world(t);
  const push = () => {
    const run = spawnSync('git', ['-C', w.dir, 'push', '--quiet', '--porcelain', 'origin', 'HEAD:refs/heads/main'], { encoding: 'utf8', env: { ...process.env, LC_ALL: 'C' } });
    assert.notEqual(run.status, 0);
    return readFailure({ out: run.stdout, err: run.stderr });
  };
  commitIn(w.dir, 'archives/mine.md', 'mine\n', 'mine');
  w.raceIn('archives/theirs.md')();
  assert.equal(push().kind, 'moved', 'not fetched yet');
  git(w.dir, 'fetch', '--quiet', 'origin');
  assert.equal(push().kind, 'moved', 'fetched, not merged');
  git(w.dir, 'merge', '--quiet', '--no-edit', 'origin/main');
  commitIn(w.other, 'archives/late.md', 'late\n', 'late');
  git(w.other, 'push', '--quiet', 'origin', 'HEAD:refs/heads/side');
  const hook = body => fs.writeFileSync(path.join(w.remote, 'hooks', 'pre-receive'), `#!/bin/sh\n${body}\n`, { mode: 0o755 });
  // The branch moves after the push was accepted and before it is written.
  hook('unset GIT_QUARANTINE_PATH; git update-ref refs/heads/main refs/heads/side');
  const during = push();
  assert.ok(['moved', 'unsure'].includes(during.kind), JSON.stringify(during));
  assert.ok(w.remoteHas('archives/late.md'), 'the other writer won');
  git(w.dir, 'fetch', '--quiet', 'origin');
  git(w.dir, 'merge', '--quiet', '--no-edit', 'origin/main');
  hook('echo "error: rule 7 says no" >&2; exit 1');
  assert.deepEqual(push(), { kind: 'refused', reason: 'pre-receive hook declined; error: rule 7 says no', doubt: false });
});
