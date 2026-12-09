'use strict';

// The shared base lookup: every check that compares a change with its base finds the base one way.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { diffBase } = require('../scripts/toolkit-diff-base.cjs');

const ROOT = path.resolve(__dirname, '..', '..');
const SHA = 'a'.repeat(40);
const MERGE_BASE = 'b'.repeat(40);

// A fake git that answers the commands it is given and fails every other one, recording each call.
function fakeGit(answers) {
  const calls = [];
  const git = args => {
    calls.push(args.join(' '));
    const answer = answers[args.join(' ')];
    return answer === undefined ? { status: 1, stdout: '' } : { status: 0, stdout: `${answer}\n` };
  };
  return { git, calls };
}

test('the base is DIFF_BASE verified as a commit, else where HEAD left origin/main', () => {
  const cases = [
    { name: 'DIFF_BASE names a commit', environment: { DIFF_BASE: ' main ' }, answers: { 'rev-parse --verify --quiet main^{commit}': SHA }, base: SHA, calls: ['rev-parse --verify --quiet main^{commit}'] },
    { name: 'no DIFF_BASE', environment: {}, answers: { 'merge-base HEAD origin/main': MERGE_BASE }, base: MERGE_BASE, calls: ['merge-base HEAD origin/main'] },
    { name: 'a blank DIFF_BASE counts as unset', environment: { DIFF_BASE: '  ' }, answers: { 'merge-base HEAD origin/main': MERGE_BASE }, base: MERGE_BASE, calls: ['merge-base HEAD origin/main'] },
    { name: 'DIFF_BASE is not a commit', environment: { DIFF_BASE: 'nope' }, answers: { 'merge-base HEAD origin/main': MERGE_BASE }, code: 'DIFF_BASE_NOT_A_COMMIT', message: /^DIFF_BASE nope is not a commit in this checkout; fetch full history, or set DIFF_BASE to a commit$/, calls: ['rev-parse --verify --quiet nope^{commit}'] },
    { name: 'no merge base', environment: {}, answers: {}, code: 'NO_MERGE_BASE', message: /^could not find where HEAD left origin\/main; fetch origin\/main, or set DIFF_BASE to the commit to compare with$/, calls: ['merge-base HEAD origin/main'] },
  ];
  for (const item of cases) {
    const { git, calls } = fakeGit(item.answers);
    if (item.code) {
      assert.throws(() => diffBase({ git, environment: item.environment }), error => error.code === item.code && item.message.test(error.message), item.name);
    } else {
      assert.equal(diffBase({ git, environment: item.environment }), item.base, item.name);
    }
    // A DIFF_BASE that is not a commit never falls back to the merge base.
    assert.deepEqual(calls, item.calls, item.name);
  }
});

test('every check that compares with the base uses the shared lookup, with no copy of its own', () => {
  for (const rel of ['repo/scripts/check-harness-fence.cjs', 'repo/scripts/check-hook-scope.cjs', 'repo/scripts/check-diff-whitespace.cjs', 'repo/scripts/audit-skill-portability.cjs']) {
    const text = fs.readFileSync(path.join(ROOT, ...rel.split('/')), 'utf8');
    assert.match(text, /require\('\.\/toolkit-diff-base\.cjs'\)/, `${rel} loads the shared lookup`);
    assert.doesNotMatch(text, /'merge-base'/, `${rel} runs no merge-base of its own`);
  }
});
