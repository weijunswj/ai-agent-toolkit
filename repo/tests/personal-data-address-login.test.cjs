'use strict';

// The personal-data guard and the login of a web or SSH address: a login is what stands between the address's `//` and
// its host, with nothing of a path, a query or a list before it. It is no email, whatever sign stands in front of the
// address; an email after the same signs, or behind the host, is one. Every value is put together when the test runs.

const assert = require('node:assert/strict');
const test = require('node:test');
const guard = require('../../skills/secure-ci-cd/scripts/personal-data-guard.cjs');
const { pii } = require('./support/personal-data-fixtures.cjs');

const HOST = ['mailbox', 'sg'].join('.');
const at = (login, host = HOST) => `${login}${pii.at}${host}`;
const rules = (text) => guard.detect(guard.normalise(text).text).map((span) => span.rule);

// What can stand around an address: [name, before, after].
const AROUND = [
  ['nothing', '', ''], ['blanks', 'see ', ' now'], ['double quotes', '"', '"'], ['single quotes', "'", "'"], ['angle brackets', '<', '>'],
  ['a Markdown link', '[repo](', ')'], ['backticks', '`', '`'], ['square brackets', '[', ']'], ['braces', '{', '}'], ['an equals sign', 'url=', ''],
  ['a comma', 'a,', ',b'], ['a table bar', '|', '|'], ['a colon', 'url:', ''], ['a semicolon', 'a;', ';b'], ['bold marks', '**', '**'], ['an escaped line break', 'a\\n', '\\n'],
];
const ADDRESSES = [
  ['the SSH address of GitHub', `ssh://${at('git', 'github.com')}/owner/repo.git`],
  ['a web address with a login', `https://${at('deploy')}/repo`],
  ['a web address with a login and nothing behind the host', `https://${at('deploy')}`],
  ['a login with a port behind the host', `ssh://${at('deploy')}:2222/srv`],
  ['a login with a password', `https://deploy:${at('s3cret')}/repo`],
  ['a login with a password from a variable', `https://x-access-token:$${at('TOKEN')}/repo`],
  ['a login from a template slot', `https://{user}:${at('token')}/repo`],
  ['a scheme with a plus', `git+ssh://${at('deploy')}/repo`],
];

test('the login of an address is no email, whatever stands in front of the address', () => {
  for (const [around, before, after] of AROUND) {
    for (const [name, address] of ADDRESSES) assert.deepEqual(rules(`${before}${address}${after}`), [], `${name}, in or after ${around}`);
  }
});

test('an email after the same signs is still one, beside an address too', () => {
  const email = pii.email();
  for (const [around, before, after] of AROUND) {
    assert.deepEqual(rules(`${before}${email}${after}`), ['PDG-EMAIL'], `an email in or after ${around}`);
    assert.deepEqual(rules(`${before}ssh://${at('git', 'github.com')}/owner/repo${after} ${email}`), ['PDG-EMAIL'], `an email behind an address in or after ${around}`);
  }
});

// Each row stands behind an address's `//` and is no login: the address's host ended before it, or it is the login itself.
const NOT_A_LOGIN = (email) => [
  ['in the path', `https://${HOST}/u/${email}`],
  ['in the path, behind a colon', `https://${HOST}/u:${email}`],
  ['in the query of an address with a path', `https://${HOST}/u?to=${email}`],
  ['in the query of an address with no path', `https://${HOST}?to=${email}`],
  ['in the fragment', `https://${HOST}#${email.replace('.', '-')}`],
  ['in a list, after a comma', `https://${HOST},${email}`],
  ['in a list, after a comma and a port', `https://${HOST}:8443,${email}`],
  ['in a list, after a semicolon', `https://${HOST};${email}`],
  ['in a list, after a bar', `https://${HOST}|${email}`],
  ['in a form, after the address', `url=https://${HOST}&mail=${email}`],
  ['after the closing backtick', `\`https://${HOST}\`${email}`],
  ['after the closing bracket', `[https://${HOST}]${email}`],
  ['after the closing parenthesis', `(https://${HOST})${email}`],
  ['after the closing brace', `{https://${HOST}}${email}`],
  ['after the closing quote', `"https://${HOST}"${email}`],
  ['after an escaped line break', `https://${HOST}\\n${email}`],
  ['after an address with a login, in a list', `ssh://${at('git', 'github.com')},${email}`],
  ['as the login of the address', `https://${email}:secret${pii.at}${HOST}/repo`],
  ['as the login of a mail server', `smtp://${email}${pii.at}smtp.${HOST}`],
  ['after the slashes of a code comment', `//${email}`],
  ['after slashes with no scheme letter', `12://${email}`],
  ['in a mail link written with slashes', `mailto://${email}`],
];

test('behind the host of an address an email is one: in its path, its query or a list beside it', () => {
  const email = pii.email();
  for (const [name, text] of NOT_A_LOGIN(email)) assert.ok(rules(text).includes('PDG-EMAIL'), name);
});

test('a long line of addresses is read quickly', () => {
  const line = `${`https://${at('deploy')}/repo,`.repeat(5000)}${'a'.repeat(200000)}//${pii.email()}`;
  const started = Date.now();
  assert.deepEqual(rules(line), ['PDG-EMAIL']);
  assert.ok(Date.now() - started < 5000, 'read in one pass');
});
