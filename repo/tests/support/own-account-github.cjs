'use strict';

// What the merge hold reads of who is who before a merge on the task auto-merge answer (one controller
// per GitHub account, own-account.cjs): the signed-in account, one `GET user` through the transport, and
// the pull request's opener, from the pull request the closure check reads. These fakes answer both as
// GitHub does: the signed-in account opened the pull request unless a test says otherwise, and its
// description has a valid UAT: line, which a merge on that answer needs (toolkit-standing-merge.cjs). The hold
// also asks where the default branch is: GitHub has it where the test's folder does. GraphQL is refused, as in a
// cloud session or past its limit, unless a test answers it: only a merge train needs it.

const { spawnSync } = require('node:child_process');

const LOGIN = 'fixture-owner';
const BODY = 'Refs only\n\nUAT: NOT_REQUIRED (fixture)\n';

// A closure check fake that allows, with the pull request it read opened by `opener`.
const allowedFor = (opener = LOGIN) => ({ checkPullRequest: () => ({ status: 'allowed', pr: { body: BODY, user: { login: opener, type: 'User' } } }) });

// The newest commit of the default branch, as GitHub lists it when no branch is named.
const NEWEST = /^repos\/[^/]+\/[^/]+\/commits\?per_page=1$/;

// A transport answering `GET user` with `login` (null: GitHub answers 502), the default branch's commit from
// `folder` where one is given, and every other read with `rest`.
const signedIn = (login = LOGIN, rest = (method, endpoint) => ({ status: endpoint === 'graphql' ? 403 : 404 }), folder = null) => ({
  request(method, endpoint, body) {
    if (folder && method === 'GET' && NEWEST.test(endpoint)) {
      const sha = spawnSync('git', ['rev-parse', 'refs/remotes/origin/main'], { cwd: folder, encoding: 'utf8', windowsHide: true }).stdout.trim();
      return { status: 200, json: [{ sha }] };
    }
    if (endpoint !== 'user') return rest(method, endpoint, body);
    return login === null ? { status: 502, json: null } : { status: 200, json: { login } };
  },
});

module.exports = { BODY, LOGIN, NEWEST, allowedFor, signedIn };
