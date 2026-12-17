'use strict';

// What the merge hold reads of who is who before a merge on the task auto-merge answer (one controller
// per GitHub account, own-account.cjs): the signed-in account, one `GET user` through the transport, and
// the pull request's opener, from the pull request the closure check reads. These fakes answer both as
// GitHub does: the signed-in account opened the pull request unless a test says otherwise, and its
// description has a valid UAT: line, which a merge on that answer needs (toolkit-standing-merge.cjs).

const LOGIN = 'fixture-owner';
const BODY = 'Refs only\n\nUAT: NOT_REQUIRED (fixture)\n';

// A closure check fake that allows, with the pull request it read opened by `opener`.
const allowedFor = (opener = LOGIN) => ({ checkPullRequest: () => ({ status: 'allowed', pr: { body: BODY, user: { login: opener, type: 'User' } } }) });

// A transport answering `GET user` with `login` (null: GitHub answers 502) and every other read with `rest`.
const signedIn = (login = LOGIN, rest = () => ({ status: 404 })) => ({
  request(method, endpoint, body) {
    if (endpoint !== 'user') return rest(method, endpoint, body);
    return login === null ? { status: 502, json: null } : { status: 200, json: { login } };
  },
});

module.exports = { BODY, LOGIN, allowedFor, signedIn };
