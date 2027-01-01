'use strict';

// A merge waits for the owner when Toolkit cannot tell what it lands: members or tiers that cannot be read, no
// time left, a default branch GitHub does not name or this folder does not have, or an eligibility check that
// does not say yes. Kept apart from toolkit-train-owner.test.cjs so each file stays well within its time budget;
// both share the trains of support/train-owner-scene.cjs.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const { TrainOwner } = require('../scripts/toolkit-train-owner.cjs');
const { userStateDirectory } = require('../scripts/toolkit-user-state.cjs');
const { NEWEST } = require('./support/own-account-github.cjs');
const { HOSTS, SESSION, found, scene, commit, judged, waits, lands, at, clean } = require('./support/train-owner-scene.cjs');

test.after(clean);

test('members or tiers that cannot be read ask, naming what was not read', () => {
  const s = scene('normal');
  const whole = s.body;
  const asks = (change, expected) => {
    const before = { permission: s.permission, body: s.body, github: s.github, comments: s.comments, cut: s.cut, open: s.open, more: s.more };
    Object.assign(s, change);
    waits(s, new RegExp(`example/repo#50 is a merge train, but Toolkit could not tell whether it lands a RISKY pull request \\(${expected}\\)`));
    Object.assign(s, before);
    lands(s, `after: ${expected}`);
  };
  asks({ github: 502 }, 'GitHub did not answer the read of its members');
  asks({ comments: { 2: [] } }, 'no review verdict names the tier of #2');
  asks({ comments: { 2: [{ ...s.verdict(2, 'NORMAL'), authorAssociation: 'NONE' }] } }, 'no review verdict names the tier of #2');
  // #1808 row 325: a review by an account whose right to write here could not be read is said as that, never as no review.
  asks({ permission: { status: 502, json: null }, comments: { 2: [{ ...s.verdict(2, 'RISKY'), authorAssociation: 'NONE' }] } }, 'Whether the author of a comment that holds a record can write to this repository could not be read \\(GitHub answered 502\\).*');
  asks({ cut: 2 }, 'the review comments of #2 could not be read in full');
  asks({ more: true }, 'this repository has more open pull requests than Toolkit reads');
  asks({ open: [{ number: 'x' }] }, 'the open pull requests could not be read');
  asks({ body: whole.replace(s.heads[2], 'e'.repeat(40)) }, 'its table lists #2 at a head the train does not hold');
  asks({ body: whole.replace(s.heads[2], s.heads[1]) }, 'it names two heads for #2');
});

test('no time left, or git that cannot answer, asks', () => {
  const s = scene('normal');
  const owner = extra => new TrainOwner({ cwd: s.f.repo, base: s.main, repository: 'example/repo', transport: () => s.transport, ...extra }).waits({ number: 50, body: s.body }, s.head);
  assert.equal(owner({}), null);
  assert.deepEqual(owner({ deadline: globalThis.performance.now() + 500 }), found({ unread: 'Toolkit ran out of its own time before reading all of it', late: true }));
  assert.deepEqual(owner({ cwd: s.f.root }), found({ unread: 'git could not read its commits here (log)' }));
  assert.deepEqual(owner({ transport: () => { throw new Error('gh is missing'); } }), found({ unread: 'GitHub did not answer the read of its members' }));
});

// PR 2150 G2d L7. Red with the hook call's deadline left out of the train check: the merge goes through.
test('a hook call with its time used up before the train is read refuses once, then asks', t => {
  const s = scene('normal');
  const start = globalThis.performance.now();
  let now = start;
  t.mock.method(globalThis.performance, 'now', () => now);
  // The call's time ends with the signed-in account's read, the last before the train's, or in the train's own.
  for (const last of ['user', 'graphql']) {
    const transport = { request: (method, endpoint, body, ...rest) => {
      const answer = s.transport.request(method, endpoint, body, ...rest);
      const members = endpoint === 'graphql';
      if (endpoint === 'user' ? last === 'user' : members) now += 10 * 60 * 1000;
      if (members && last === 'graphql') throw Object.assign(new Error('spawnSync gh ETIMEDOUT'), { code: 'ETIMEDOUT' });
      return answer;
    } };
    for (const host of HOSTS) {
      fs.rmSync(path.join(userStateDirectory(s.f.opts.registryOptions), 'merge-train'), { recursive: true, force: true });
      const again = () => { now = start; return judged(s, { host, session: `late-${last}-${host}`, options: { transport, deadline: start + 5 * 60 * 1000 } }) || 'the merge went through'; };
      assert.match(again(), /could not be read \(Toolkit ran out of its own time before reading all of it\), so this merge is refused\. Retry it; run the same merge again/, `${last} on ${host}`);
      assert.match(again(), /could not tell whether it lands a RISKY pull request \(Toolkit ran out of its own time before reading all of it\)/, `${last} on ${host}`);
    }
  }
});

// The owner, 13 Dec 2026: a merge went through on the standing answer just after the eligibility check had
// not said yes. Red before: the hold read the scope alone, and read a head the default branch already holds
// as a pull request that changes nothing.
test('a merge the eligibility check does not say yes to shows the owner\'s card', () => {
  const s = scene('normal');
  const eligible = require('../scripts/toolkit-auto-merge-eligible.cjs');
  const sink = { write: () => true };
  // One pull request, no train: the check's exit code for it, with its description read from a file.
  const saved = path.join(s.f.root, 'description.md');
  const lone = (head, body) => {
    Object.assign(s, { head, body });
    fs.writeFileSync(saved, body);
    return eligible.main(['--base', s.main, '--head', head, '--body-file', saved], { cwd: s.f.repo, stdout: sink, stderr: sink });
  };
  const card = /Merge example\/repo#50 at /;
  assert.equal(lone(s.heads[1], 'Change.\n\nUAT: NOT_REQUIRED (internal)\n'), 0);
  lands(s, 'the check says yes');
  for (const [body, expected] of [
    ['Change.\n', /the eligibility check does not pass example\/repo#50: its description has no UAT: line, so this merge needs the user's typed approval/],
    ['', /its description has no UAT: line \(the pull request body is empty\)/],
    ['Change.\n\n- UAT: PASSED (x)\n', /its description has a UAT: line that does not count \(/],
    ['UAT: NOT_REQUIRED (x)\nUAT: PASSED (y)\n', /its description has a UAT: line that does not count \(/],
  ]) {
    assert.equal(lone(s.heads[1], body), 1, body);
    waits(s, expected, body);
    assert.match(judged(s), card, body);
  }
  // A head the default branch already holds: the check exits 2, as it did before that merge.
  assert.equal(lone(s.main, 'Change.\n\nUAT: NOT_REQUIRED (internal)\n'), 2);
  waits(s, /cannot read the changes of example\/repo#50 .* it waits for the user's typed merge/);
  assert.match(judged(s), card);
});

// PR 2168 G2 L3. Red before: the first landed with no card and the second asked for one.
test('the merge rules are compared with the default branch as GitHub has it, not this folder\'s copy', () => {
  const s = scene('normal');
  const { f } = s;
  const CI = '.github/workflows/ci.yml';
  const newer = commit(f, 'main', { [CI]: 'name: newer\n' });
  const back = commit(f, newer, { [CI]: fs.existsSync(path.join(f.repo, CI)) ? fs.readFileSync(path.join(f.repo, CI), 'utf8') : '' });
  const plain = commit(f, newer, { 'p.txt': 'plain\n' });
  s.main = newer;
  waits(at(s, back, []), /changes the merge rules \(\.github\/workflows\/ci\.yml: /, 'a newer CI workflow change put back');
  lands(at(s, plain, []), 'a normal one that merged the newer default branch');
  // A commit this folder does not have: the step is a fetch, then the user's approval.
  s.main = 'f'.repeat(40);
  waits(s, /this folder's copy of the default branch is behind GitHub's/);
  assert.match(judged(s), /^Toolkit: this folder's copy of the default branch is behind GitHub's: run git fetch origin, then run this merge again\. Only if it is refused again: /);
  for (const host of HOSTS) assert.match(judged(s, { host, session: `${SESSION}-${host}` }), /git fetch origin/, host);
  s.main = null;
  waits(s, /GitHub did not say where the default branch is, so Toolkit cannot tell whether example\/repo#50 changes the merge rules/);
  assert.match(judged(s), /^Toolkit: [^:]*: run this merge again\. Only if it is refused again: /);
});

test('no time left to read GitHub\'s default branch refuses, says it was time, and a retry works', t => {
  const s = scene('normal');
  const start = globalThis.performance.now();
  let now = start;
  t.mock.method(globalThis.performance, 'now', () => now);
  // The read itself outlasts the call, or nothing of the call is left for it.
  const slow = { request: (method, endpoint) => { if (!NEWEST.test(endpoint)) return s.transport.request(method, endpoint); now += 10 * 60 * 1000; throw Object.assign(new Error('spawnSync gh ETIMEDOUT'), { code: 'ETIMEDOUT' }); } };
  for (const host of HOSTS) {
    for (const options of [{ transport: slow, deadline: start + 60 * 1000 }, { deadline: start + 500 }]) {
      now = start;
      const text = judged(s, { host, session: `main-late-${host}`, options });
      assert.match(text || 'the merge went through', /Toolkit ran out of its own time before reading where GitHub's default branch is/, host);
      assert.doesNotMatch(text, /GitHub did not/);
    }
    now = start;
    assert.equal(judged(s, { host, session: `main-late-${host}` }), null, `${host}: the retry`);
  }
});
