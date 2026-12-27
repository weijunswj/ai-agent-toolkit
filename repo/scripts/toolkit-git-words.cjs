'use strict';

// What Git says, read by its words. Git speaks the user's language, so whoever reads its words starts it with plainGit,
// which makes it speak plain English. Loads nothing: a session-start hook uses it while the Toolkit checkout may be moving.

const plainGit = (env = process.env) => ({ ...env, LC_ALL: 'C' });

// Whether a fetch failed because Git could not sign in, by what it said when started with plainGit. The fetch is then
// tried again with each of CREDENTIAL_HELPERS, which may hold the saved sign-in. HTTP 403 counts: the server knew the
// account and refused it, and a saved one may be another. "Permission denied" counts only as SSH says it; Git says the
// same of a file on this computer.
const CREDENTIAL_HELPERS = Object.freeze(['manager', 'manager-core']);
const SIGN_IN_FAILED = /SEC_E_NO_CREDENTIALS|could not read (?:Username|Password)|Authentication failed|Permission denied(?: \(|, please try again)|terminal prompts disabled|returned error: 40[13]/i;
const signInFailed = said => SIGN_IN_FAILED.test(String(said || ''));

module.exports = Object.freeze({ CREDENTIAL_HELPERS, plainGit, signInFailed });
