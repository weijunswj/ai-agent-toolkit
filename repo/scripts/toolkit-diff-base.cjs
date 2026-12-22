'use strict';

// The commit a change is compared with: DIFF_BASE when set (CI: the main commit the pull request's
// merge was built on, or the previous main tip on a push to main), else where HEAD left origin/main.
// Shared by the checks that compare a change with its base, so each one finds the base the same way
// and says the same thing when it cannot.
//
// `git(args)` runs git in the checkout and returns spawnSync's result; `environment` holds DIFF_BASE.
// Returns the full commit id, or throws an Error whose `code` is DIFF_BASE_NOT_A_COMMIT or
// NO_MERGE_BASE, with the fix in its message.

function diffBase({ git, environment = process.env }) {
  const requested = String(environment.DIFF_BASE || '').trim();
  if (requested) {
    const verified = git(['rev-parse', '--verify', '--quiet', `${requested}^{commit}`]);
    if (verified.status !== 0) throw baseError('DIFF_BASE_NOT_A_COMMIT', `DIFF_BASE ${requested} is not a commit in this checkout; fetch full history, or set DIFF_BASE to a commit`);
    return verified.stdout.trim();
  }
  const mergeBase = git(['merge-base', 'HEAD', 'origin/main']);
  if (mergeBase.status !== 0) throw baseError('NO_MERGE_BASE', 'could not find where HEAD left origin/main; fetch origin/main, or set DIFF_BASE to the commit to compare with');
  return mergeBase.stdout.trim();
}

function baseError(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

module.exports = Object.freeze({ diffBase });
