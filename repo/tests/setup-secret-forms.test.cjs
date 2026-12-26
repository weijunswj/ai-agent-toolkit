'use strict';

// No password or token shows in setup's own text, however it is written. Each value here is made up.
// The rows are a break list: per place where the hiding code stops, skips or lets something through, inputs that meet
// its condition and must still be hidden. place: that rule. main: what the code before it did with the same text,
// 'shown' (a part of the value stayed), 'too much' (it also hid what is no secret), 'less' (the value alone, without the
// address round it), 'no quote' (without the quote that closes it), or 'right'.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const core = require('../scripts/setup-toolkit-core.cjs');
const { screen, reportSetupError, SetupStepError } = require('../scripts/setup-after-questions.cjs');
const { hideSecrets, holdsSecret, hideInData, say } = require('../scripts/toolkit-secret-words.cjs');
const { defineCodexSetup } = require('../scripts/setup-core-codex.cjs');
const { tmpRoot } = require('./toolkit-setup-test-support.cjs');
const { SECRET_SHAPES } = require('../../skills/github-program-reconciler/scripts/programme-state.cjs');

const raw = String.raw;
const BREAK = '\\\n';

// [text, what setup shows, main]. "hunter2" and "swordfish" are the secrets in all of them.
const FORMS = {
  'a sign-in without a name': [
    ['curl -u :hunter2 http://localhost:8080 at 10:30', 'curl -u :<hidden> http://localhost:8080 at 10:30', 'shown'],
    ['curl -u ":hunter2" -x', 'curl -u ":<hidden>" -x', 'shown'],
    ["curl --user=':hunter2 swordfish' -x", "curl --user=':<hidden>' -x", 'shown'],
    ['curl --user=:hunter2 -x', 'curl --user=:<hidden> -x', 'shown'],
    ['curl --proxy-user :hunter2 -x', 'curl --proxy-user :<hidden> -x', 'shown'],
    ['curl "-u   :hunter2" -x', 'curl "-u   :<hidden>" -x', 'shown'],
    [raw`\"-u :hunter2\" -x`, raw`\"-u :<hidden>\" -x`, 'shown'],
    [raw`[\"-u\", \":hunter2\"]`, raw`[\"-u\", \":<hidden>\"]`, 'shown'],
    ['["--user",":hunter2","-x"]', '["--user",":<hidden>","-x"]', 'shown'],
    ["curl -u':hunter2' -x", "curl -u':<hidden>' -x", 'shown'],
    ['curl -u:hunter2 -x && curl -ume:swordfish -x', 'curl -u:<hidden> -x && curl -ume:<hidden> -x', 'shown'],
    ['curl -u ::hunter2 -x', 'curl -u :<hidden> -x', 'shown'],
    ['curl -u :"hunter2 swordfish" -x', 'curl -u :<hidden> -x', 'shown'],
    ['curl -u :hunter2 && curl --user ":swordfish"', 'curl -u :<hidden> && curl --user ":<hidden>"', 'shown'],
  ],
  'a sign-in without a password': [
    ['curl -u hunter2: https://example.com', 'curl -u <hidden>: https://example.com', 'shown'],
    ['curl -u hunter2: -X GET', 'curl -u <hidden>: -X GET', 'shown'],
    ['curl --user "hunter2:" -x', 'curl --user "<hidden>:<hidden>" -x', 'shown'],
    ["curl '-u hunter2:' -x", "curl '-u <hidden>:<hidden>' -x", 'shown'],
  ],
  'a value split over lines': [
    [`curl -u ${BREAK}  :hunter2 -x`, `curl -u ${BREAK}  :<hidden> -x`, 'shown'],
    [`curl -u ${BREAK}  me:hunter2 ${BREAK}  -x :8080`, `curl -u ${BREAK}  me:<hidden> ${BREAK}  -x :8080`, 'shown'],
    [`curl -u me:${BREAK}hunter2 -x`, 'curl -u me:<hidden> -x', 'shown'],
    [`curl -u me${BREAK}:hunter2 -x`, `curl -u me${BREAK}:<hidden> -x`, 'shown'],
    [`curl -u me:hun${BREAK}hunter2 -x`, 'curl -u me:<hidden> -x', 'shown'],
    [`curl -u "me:a${BREAK}hunter2" -x`, 'curl -u "me:<hidden>" -x', 'shown'],
    ['gh --token `\n  hunter2 -x', 'gh --token `\n  <hidden> -x', 'shown'],
    ['gh --token ^\n  hunter2 -x', 'gh --token ^\n  <hidden> -x', 'shown'],
    [`fooKey: --token ${BREAK} hunter2 next`, 'fooKey: <hidden> next', 'shown'],
    [`Authorization: Bearer ${BREAK} hunter2\nnext`, 'Authorization: <hidden>\nnext', 'shown'],
    [`sent Bearer abcdefgh${BREAK}hunter2 twice`, 'sent Bearer <hidden> twice', 'shown'],
    [`https://me:a${BREAK}hunter2@example.com/x`, 'https://<hidden>@example.com/x', 'shown'],
    ['password="a\nhunter2" next', 'password=<hidden> next', 'shown'],
    ["token: 'a\nhunter2'\nnext", 'token: <hidden>\nnext', 'shown'],
    ['curl -u "me:a\nhunter2" -x', 'curl -u "me:<hidden>" -x', 'shown'],
    ['secret: |\n  hunter2\n  swordfish\nnext', 'secret: <hidden>\nnext', 'shown'],
    ['private_key: >-\n  hunter2\n\n  swordfish\nnext', 'private_key: <hidden>\nnext', 'shown'],
    ['password = @"\nhunter2 "a" swordfish\n"@ next', 'password = <hidden> next', 'shown'],
    ['password = """\nhunter2 "a" swordfish""" next', 'password = <hidden> next', 'shown'],
    ['"cookie": [\n "a",\n "hunter2"\n]\nnext', '"cookie": <hidden>\nnext', 'shown'],
  ],
  // For each name, old and new. The code before hid a name whose capital or -auth marks it in a later step, so an inner
  // name of the older list was hidden first.
  ...Object.fromEntries(['sessionKey', 'encryptionKey', 'fooKey', 'apiKey', 'secret', 'my-auth'].map((name) => [name, /^(?:fooKey|my-auth)$/.test(name) ? 'right' : 'shown']).map(([name, main]) => [`a name inside the value of ${name}`, [
    [`{"${name}": {"token": "hunter2"}, "name": "x"}`, `{"${name}": <hidden>, "name": "x"}`, main],
    [`{"${name}": {"id": 5, "value": "hunter2 }"}, "name": "x"}`, `{"${name}": <hidden>, "name": "x"}`, 'shown'],
    [`{"${name}": ["a", "hunter2"], "name": "x"}`, `{"${name}": <hidden>, "name": "x"}`, 'shown'],
    [raw`{\"${name}\": {\"token\": \"a \\\"hunter2\"}, \"name\": 1}`, raw`{\"${name}\": <hidden>, \"name\": 1}`, main],
    [`${name}:\npassword: hunter2\nnext: x`, `${name}:\n<hidden>\nnext: x`, main],
    [`${name}:\n  id: 5\n  value: hunter2\nnext: x`, `${name}:\n  <hidden>\nnext: x`, 'shown'],
    [`${name}:\n- a\n- hunter2\nnext: x`, `${name}:\n<hidden>\nnext: x`, 'shown'],
    [`Invalid ${name}: --token hunter2 next`, `Invalid ${name}: <hidden> next`, 'shown'],
    [`Invalid ${name}: --id 5 --token hunter2 next`, `Invalid ${name}: <hidden> --token <hidden> next`, 'right'],
    [`${name}: "token": "hunter2 a" next`, `${name}: <hidden> next`, main],
  ]])),
  // A second one behind it, one that is cut off, and quotes that do not pair.
  'the end of a value': [
    ['password="hunter2\nswordfish', 'password=<hidden>', 'shown'],
    ['{"token": {"a": "x", "b": "hunter2', '{"token": <hidden>', 'shown'],
    [raw`password='C:\' and token='hunter2 swordfish' next`, 'password=<hidden> and token=<hidden> next', 'right'],
    [raw`{\"token\":\"a \\\"hunter2 b\\\" swordfish\",\"n\":1}`, raw`{\"token\":<hidden>,\"n\":1}`, 'shown'],
    ['password="a"\'b hunter2\' next', 'password=<hidden> next', 'shown'],
    ['password=a"b hunter2" next', 'password=<hidden> next', 'shown'],
    ['secret={a};hunter2 next', 'secret=<hidden> next', 'right'],
    ['password="a token="hunter2 swordfish" next', 'password=<hidden> next', 'shown'],
    ['token="a b" --password "hunter2 c" -u ":swordfish"', 'token=<hidden> --password <hidden> -u ":<hidden>"', 'shown'],
  ],
  'an option and its value, each in quotes': [
    ['{"args":["--token","hunter2","--name","x"]}', '{"args":["--token",<hidden>,"--name","x"]}', 'shown'],
    ["spawnargs: [ '--password', 'hunter2 swordfish', '-x' ]", "spawnargs: [ '--password', <hidden>, '-x' ]", 'shown'],
    [raw`{\"args\":[\"--api-key\",\"a \\\"hunter2\",\"-x\"]}`, raw`{\"args\":[\"--api-key\",<hidden>,\"-x\"]}`, 'shown'],
    ['"gh" "--token" "hunter2" next', '"gh" "--token" <hidden> next', 'shown'],
    ["'--secret'  'a'\\''b hunter2' next", "'--secret'  <hidden> next", 'shown'],
    ['[\n  "--token",\n  "hunter2",\n  "-x"\n]', '[\n  "--token",\n  <hidden>,\n  "-x"\n]', 'shown'],
    ['["--token","--hunter2"] ["--pass","swordfish"]', '["--token",<hidden>] ["--pass",<hidden>]', 'shown'],
    [`"--token" ${BREAK}  "hunter2" next`, `"--token" ${BREAK}  <hidden> next`, 'shown'],
  ],
  "git's own first words, when they name a value": [
    ['{"secret": {"error": "hunter2"}}', '{"secret": <hidden>}', 'shown'],
    ['secret:\n  error: hunter2\nnext', 'secret:\n  <hidden>\nnext', 'shown'],
    ['secret: "warning": hunter2 next', 'secret: <hidden> next', 'shown'],
    ['password: hint=hunter2 next', 'password: <hidden> next', 'right'],
  ],
  'curl with its sign-in option behind other letters, and the proxy form': [
    ['curl -sSu me:hunter2 https://example.test', 'curl -sSu me:<hidden> https://example.test', 'shown'],
    ['curl -U me:hunter2 https://example.test', 'curl -U me:<hidden> https://example.test', 'shown'],
    ['curl -sSume:hunter2 -x', 'curl -sSume:<hidden> -x', 'shown'],
    ['curl -fsSLu "me:hunter2 swordfish" -x', 'curl -fsSLu "me:<hidden>" -x', 'shown'],
    ['curl "-sSu me:hunter2" -x', 'curl "-sSu me:<hidden>" -x', 'shown'],
    ['curl -sSu :hunter2 -x', 'curl -sSu :<hidden> -x', 'shown'],
    ['curl -sSu hunter2: https://example.test', 'curl -sSu <hidden>: https://example.test', 'shown'],
    ['curl -Uhunter2: https://example.test', 'curl -U<hidden>: https://example.test', 'shown'],
    ["curl -kU 'me:hunter2' -sSu 'me:swordfish'", "curl -kU 'me:<hidden>' -sSu 'me:<hidden>'", 'shown'],
    ['curl --proxy-user me:hunter2 -#u me:swordfish', 'curl --proxy-user me:<hidden> -#u me:<hidden>', 'shown'],
    ['["curl","-sSu","me:hunter2"]', '["curl","-sSu","me:<hidden>"]', 'shown'],
    ['curl -sSu \\\n  me:hunter2 -x', 'curl -sSu \\\n  me:<hidden> -x', 'shown'],
  ],
  "PowerShell's -Uri: is no sign-in, and what is secret there goes": [
    ['curl -Uri:hunter2 -x', 'curl -Uri:<hidden> -x', 'shown'],
    ['iwr -Uri:https://me:hunter2@example.test/x', 'iwr -Uri:https://<hidden>@example.test/x', 'right'],
    ['iwr -Uri:https://example.test/x?key=hunter2', 'iwr -Uri:https://example.test/x?key=<hidden>', 'right'],
    ['iwr -Uri:https://example.test/x; curl -Ume:hunter2', 'iwr -Uri:https://example.test/x; curl -Ume:<hidden>', 'shown'],
  ],
  'a quote inside a text in quotes': [
    ["token='a'\\''b hunter2' next", 'token=<hidden> next', 'shown'],
    ["token='a'\\'' b hunter2' next", 'token=<hidden> next', 'shown'],
    [`token='a'"'"' b hunter2' next`, 'token=<hidden> next', 'shown'],
    ["token='it'' s hunter2' next", 'token=<hidden> next', 'shown'],
    ['token="a`"b hunter2" next', 'token=<hidden> next', 'shown'],
    ['token="a^" b hunter2" next', 'token=<hidden> next', 'shown'],
    ["token='a\\' b hunter2' and 'c' next", "token=<hidden> and 'c' next", 'shown'],
    ["token='a'\\''b hunter2", 'token=<hidden>', 'shown'],
    ["--password 'a'\\''b hunter2' next", '--password <hidden> next', 'shown'],
    ["curl -u 'me:a'\\''b hunter2' -x", "curl -u 'me:<hidden>' -x", 'shown'],
    ['curl -u me:a\\ hunter2 -x', 'curl -u me:<hidden> -x', 'shown'],
    ['token="ab`" token="a`"b hunter2"', 'token=<hidden>', 'shown'],
    ["token='a'\\''b hunter2' password='c'\\''d swordfish' next", 'token=<hidden> password=<hidden> next', 'shown'],
  ],
  'a value that goes on in the lines below its name': [
    ['password: first\n  hunter2\nnext: x', 'password: <hidden>\nnext: x', 'shown'],
    ['password: first\n\n  hunter2\n  swordfish\nnext', 'password: <hidden>\nnext', 'shown'],
    ['- password: first\n    hunter2\n  user: me', '- password: <hidden>\n  user: me', 'shown'],
    ['FAIL: password: first\n  hunter2\nnext', 'FAIL: password: <hidden>\nnext', 'shown'],
    ['[main] token: first\n\thunter2\nnext', '[main] token: <hidden>\nnext', 'shown'],
    ['2026-12-25T10:00:00Z token: first\n  hunter2', '2026-12-25T10:00:00Z token: <hidden>', 'shown'],
    ['password=first\n  hunter2\nnext', 'password=<hidden>\nnext', 'shown'],
    ['Authorization: Basic a\n  hunter2\nnext', 'Authorization: <hidden>\nnext', 'shown'],
    ['token: a\n  hunter2\npassword: b\n  swordfish\nnext', 'token: <hidden>\npassword: <hidden>\nnext', 'shown'],
  ],
  'a raw quote or angle bracket in the password of an address': [
    ['https://me:zeta1"hunter2@example.test/x.git', 'https://<hidden>@example.test/x.git', 'shown'],
    ['https://me:zeta1<hunter2@example.test/x.git', 'https://<hidden>@example.test/x.git', 'shown'],
    ['https://me:zeta1>hunter2@example.test/x.git', 'https://<hidden>@example.test/x.git', 'shown'],
    ['"https://me:ze"hunter2@example.test/x.git" next', '"https://<hidden>@example.test/x.git" next', 'shown'],
    ['https://me:ze","hunter2@example.test/x', 'https://<hidden>@example.test/x', 'shown'],
    ['https://me:"hunter2"@example.test/x', 'https://<hidden>@example.test/x', 'shown'],
    ['https://ze"hunter2@example.test/x', 'https://<hidden>@example.test/x', 'shown'],
    ['https://a.b">hunter2@example.test/x', 'https://<hidden>@example.test/x', 'shown'],
    ['<https://example.test/x>;<https://me:ze"hunter2@example.test/y>', '<https://example.test/x>;<https://<hidden>@example.test/y>', 'shown'],
    ['{"a":"https://example.test/x","b":"https://me:ze>hunter2@example.test"}', '{"a":"https://example.test/x","b":"https://<hidden>@example.test"}', 'shown'],
    ["fatal: unable to access 'https://me:a hunter2@example.test/x/': denied", "fatal: unable to access 'https://<hidden>@example.test/x/': denied", 'shown'],
    ['https:\\/\\/me:hunter2@example.test\\/x', 'https:\\/\\/<hidden>@example.test\\/x', 'shown'],
    ['https://example.test/x?key=ze"hunter2&y=1', 'https://example.test/x?key=<hidden>&y=1', 'shown'],
    ['https://example.test/x?key=ze">hunter2 next', 'https://example.test/x?key=<hidden> next', 'shown'],
    ['https://example.test/x?key=<hunter2>&sig=swordfish', 'https://example.test/x?key=<hidden>&sig=<hidden>', 'shown'],
    ['https://example.test/x?sig="hunter2"&key=swordfish', 'https://example.test/x?sig=<hidden>&key=<hidden>', 'shown'],
  ],
  'a port in front of the password, a space in it, and a host in brackets': [
    ['https://me:8080hunter2@example.test/x', 'https://<hidden>@example.test/x', 'right'],
    ['https://me:80/hunter2@example.test/x', 'https://<hidden>@example.test/x', 'shown'],
    ['https://:80/hunter2@example.test/x', 'https://<hidden>@example.test/x', 'shown'],
    ['"https://me:80/a/hunter2@example.test:8443/x" https://me:1/swordfish@localhost/x', '"https://<hidden>@example.test:8443/x" https://<hidden>@localhost/x', 'shown'],
    ['http://localhost:80/x https://me:80/hunter2@example.test', 'http://localhost:80/x https://<hidden>@example.test', 'shown'],
    ['https://me:80/a@b.test/hunter2@example.test/x', 'https://<hidden>@example.test/x', 'shown'],
    ['https://me:8080"hunter2@example.test/x', 'https://<hidden>@example.test/x', 'shown'],
    ['https://example.test:80/x https://me:80hunter2@example.test/x', 'https://example.test:80/x https://<hidden>@example.test/x', 'right'],
    ['https://me:8080@example.test/x https://me:hunter2@example.test/x', 'https://<hidden>@example.test/x https://<hidden>@example.test/x', 'right'],
    ['https://me:hunter2 swordfish@example.test https://a:b hunter2@example.test', 'https://<hidden>@example.test https://<hidden>@example.test', 'shown'],
    ['see https://example.test/x and https://me:a hunter2@example.test/y', 'see https://example.test/x and https://<hidden>@example.test/y', 'shown'],
    ["'https://me:hunter2 @example.test/x' next", "'https://<hidden>@example.test/x' next", 'shown'],
    ['https://me:a hunter2 b@example.test/x', 'https://<hidden>@example.test/x', 'shown'],
    ['http://[::1]:hunter2@example.test/x', 'http://<hidden>@example.test/x', 'right'],
    ['http://[::1]:8080/x http://me:hunter2@[::1]:8080/x', 'http://[::1]:8080/x http://<hidden>@[::1]:8080/x', 'right'],
    ['https://[ab:hunter2@example.test/x', 'https://<hidden>@example.test/x', 'right'],
    ['https://[ab:c]hunter2@example.test/x', 'https://<hidden>@example.test/x', 'right'],
  ],
  'an ssh address keeps a plain user name, and nothing else': [
    ['ssh://git:hunter2@example.test/x', 'ssh://<hidden>@example.test/x', 'right'],
    ['ssh://git@example.test/x https://hunter2@example.test/x', 'ssh://git@example.test/x https://<hidden>@example.test/x', 'too much'],
    ['ssh://git@example.test/x?token=hunter2', 'ssh://git@example.test/x?token=<hidden>', 'too much'],
    ['ssh://git%3Ahunter2@example.test/x', 'ssh://<hidden>@example.test/x', 'right'],
    ['ssh://git@example.test:hunter2@example.test/x', 'ssh://<hidden>@example.test/x', 'right'],
    ['git+ssh://git@example.test/x ssh://git:hunter2@example.test/x', 'git+ssh://git@example.test/x ssh://<hidden>@example.test/x', 'too much'],
    ['ssh://sk-abcdehunter2@example.test/x', 'ssh://<hidden>@example.test/x', 'right'],
  ],
  'a quote or bracket that was open before the value stays': [
    ['git clone "https://example.test/x.git?access_token=hunter2" there', 'git clone "https://example.test/x.git?access_token=<hidden>" there', 'too much'],
    ['x "https://example.test/x?token=hunter2", "https://example.test/y?token=swordfish"', 'x "https://example.test/x?token=<hidden>", "https://example.test/y?token=<hidden>"', 'too much'],
    ['{"url":"https://example.test/x?token=hunter2"}', '{"url":"https://example.test/x?token=<hidden>"}', 'too much'],
    ['bash -c "curl -u me:hunter2"', 'bash -c "curl -u me:<hidden>"', 'too much'],
    ['curl -H "Authorization: Bearer hunter2"', 'curl -H "Authorization: <hidden>"', 'too much'],
    ['<https://example.test?token=hunter2>', '<https://example.test?token=<hidden>>', 'too much'],
    ['echo "a" --token=hunter2" next', 'echo "a" --token=<hidden> next', 'right'],
    ["it's token=hunter2' next", "it's token=<hidden> next", 'right'],
    ['echo "token=ze"hunter2"" next', 'echo "token=<hidden>" next', 'too much'],
  ],
  // A path reader keeps one slash of "https://", on Windows a backslash, and JSON doubles that. Main knew two "/" only.
  'an address with more or fewer slashes after its scheme, of either kind': [
    ['/a/https:/me:hunter2@example.test/x.git', '/a/https:/<hidden>@example.test/x.git', 'shown'],
    [raw`C:\a\https:\me:hunter2@example.test\x.git`, raw`C:\a\https:\<hidden>@example.test\x.git`, 'shown'],
    [raw`"C:\\a\\https:\\me:hunter2@example.test\\x.git" --hub "C:\\b"`, raw`"C:\\a\\https:\\<hidden>@example.test\\x.git" --hub "C:\\b"`, 'shown'],
    [raw`"C:\\\\a\\\\https:\\\\hunter2@example.test\\\\x"`, raw`"C:\\\\a\\\\https:\\\\<hidden>@example.test\\\\x"`, 'shown'],
    ['https:///me:hunter2@example.test/x https:////swordfish@example.test/y', 'https:///<hidden>@example.test/x https:////<hidden>@example.test/y', 'shown'],
    [raw`https:/\me:hunter2@example.test/x https:\/\/\/me:swordfish@example.test\/y`, raw`https:/<hidden>@example.test/x https:\/\/\/<hidden>@example.test\/y`, 'shown'],
    [raw`https:\:hunter2@example.test\x git+https:/me:swordfish@example.test/x`, raw`https:\<hidden>@example.test\x git+https:/<hidden>@example.test/x`, 'shown'],
    [raw`HTTPS:\nick:hunter2@example.test`, raw`HTTPS:\<hidden>@example.test`, 'shown'],
  ],
  'a drive letter in front of the address': [
    ['C:/me:x@y.test https:/me:hunter2@example.test/x', 'C:/me:x@y.test https:/<hidden>@example.test/x', 'shown'],
    [raw`C:\me\x@y\https:\hunter2@example.test\x`, raw`C:\me\x@y\https:\<hidden>@example.test\x`, 'shown'],
    ['a://me:hunter2@example.test/x', 'a://<hidden>@example.test/x', 'right'],
    ['C:/a:b@c/postgres:/me:hunter2@db.test/x D:/ftp:/me:swordfish@example.test', 'C:/a:b@c/postgres:/<hidden>@db.test/x D:/ftp:/<hidden>@example.test', 'shown'],
  ],
  'a file address with a drive': [
    ['file:///C:/a/https:/me:hunter2@example.test/x', 'file:///C:/a/https:/<hidden>@example.test/x', 'shown'],
    ['file:/me:hunter2@example.test/x', 'file:/<hidden>@example.test/x', 'shown'],
    ['file:///C:/a@b.test file:///me:hunter2@example.test/x', 'file:///C:/a@b.test file:///<hidden>@example.test/x', 'shown'],
    ['file://me:hunter2@example.test/x', 'file://<hidden>@example.test/x', 'right'],
  ],
  'a backslash in the name or the password': [
    [raw`https:\first.last:hunter2\a@example.test\x`, raw`https:\<hidden>@example.test\x`, 'shown'],
    [raw`https:\example.test\x@1 https:\me:hunter2@example.test\x`, raw`https:\example.test\x@1 https:\<hidden>@example.test\x`, 'shown'],
    [raw`https:\corp\me:hunter2@example.test\x https:\corp.test\me:swordfish@example.test\x`, raw`https:\<hidden>@example.test\x https:\<hidden>@example.test\x`, 'shown'],
    [raw`https:\me:a\b\hunter2@[::1]:80\x`, raw`https:\<hidden>@[::1]:80\x`, 'shown'],
  ],
  'a port in front of a path, with one slash': [
    [raw`https:\me:80\hunter2@example.test\x`, raw`https:\<hidden>@example.test\x`, 'shown'],
    [raw`https:\example.test:80\x https:\me:80\hunter2@example.test\x`, raw`https:\example.test:80\x https:\<hidden>@example.test\x`, 'shown'],
    [raw`https:\\:80\\hunter2@example.test\\x`, raw`https:\\<hidden>@example.test\\x`, 'shown'],
    ['https://a?#:80/hunter2@example.test/x', 'https://<hidden>@example.test/x', 'right'],
    ['https:/me:80hunter2@example.test/x https:/me:80/a@b.test/swordfish@example.test/x', 'https:/<hidden>@example.test/x https:/<hidden>@example.test/x', 'shown'],
  ],
  'digits and closing signs that could be a port at the end': [
    ['https:/me:80.hunter2@example.test/x', 'https:/<hidden>@example.test/x', 'shown'],
    [raw`https:\me:8080"hunter2@example.test\x`, raw`https:\<hidden>@example.test\x`, 'shown'],
    ['https:/example.test:80, https:/me:80,hunter2@example.test/x', 'https:/example.test:80, https:/<hidden>@example.test/x', 'shown'],
    ['https:/me:80;:hunter2@example.test/x', 'https:/<hidden>@example.test/x', 'shown'],
  ],
  'a plain user name of ssh, with one slash': [
    [raw`ssh:\git:hunter2@example.test\x`, raw`ssh:\<hidden>@example.test\x`, 'shown'],
    ['ssh:/git@example.test/x https:/hunter2@example.test/x', 'ssh:/git@example.test/x https:/<hidden>@example.test/x', 'shown'],
    [raw`ssh://\hunter2@example.test/x`, 'ssh://<hidden>@example.test/x', 'right'],
    ['ssh:/git%3Ahunter2@example.test/x', 'ssh:/<hidden>@example.test/x', 'shown'],
    [raw`sftp:\git@example.test\x ssh:/git@example.test:hunter2@example.test/x`, raw`sftp:\git@example.test\x ssh:/<hidden>@example.test/x`, 'shown'],
  ],
  // Each place ahead is looked for once, so what was found for one address must be right for the next one too.
  'an address behind others on its line': [
    ['https:/a.test/x https:/me:hunter2@example.test/x https:/me:swordfish@example.test/y', 'https:/a.test/x https:/<hidden>@example.test/x https:/<hidden>@example.test/y', 'shown'],
    ['https:/a:1/?x@b.test https:/me:80/hunter2@example.test/x?y', 'https:/a:1/?x@b.test https:/<hidden>@example.test/x?y', 'shown'],
    ['"https:/a.test/x","https:/me:hunter2@example.test/x","https:/b.test/","https:/swordfish@example.test/x"', '"https:/a.test/x","https:/<hidden>@example.test/x","https:/b.test/","https:/<hidden>@example.test/x"', 'shown'],
    ['https:/a.test:1/x,https:/me:hunter2@b.test/c@d\nhttps:/me:swordfish@example.test/x', 'https:/a.test:1/x,https:/<hidden>@d\nhttps:/<hidden>@example.test/x', 'shown'],
    ['https:/a.test/"x https:/b.test/">y https:/me:hunter2@example.test/x', 'https:/a.test/"x https:/b.test/">y https:/<hidden>@example.test/x', 'shown'],
  ],
  'a row of quotes and brackets in the password, of which none closes': [
    ['https:/me:a"""hunter2@example.test/x', 'https:/<hidden>@example.test/x', 'shown'],
    ['https:/me:a">"hunter2@example.test/x"" next', 'https:/<hidden>@example.test/x"" next', 'shown'],
    ['"https:/example.test/x">y https:/me:b">)hunter2@example.test/z', '"https:/example.test/x">y https:/<hidden>@example.test/z', 'shown'],
    ['https://b.test"""@example.test"""hunter2@example.test/x', 'https://<hidden>@example.test/x', 'right'],
  ],
  'a space in the password, with one slash': [
    ['https:/me:a hunter2@example.test/x', 'https:/<hidden>@example.test/x', 'shown'],
    [raw`"C:\a\https:\me:a hunter2 b@example.test\x" next`, raw`"C:\a\https:\<hidden>@example.test\x" next`, 'shown'],
    ['https:/example.test:80 https:/me:hunter2 swordfish@example.test/x', 'https:/example.test:80 https:/<hidden>@example.test/x', 'shown'],
    [raw`https:\example.test\x and https:\\me:a hunter2@example.test\\x`, raw`https:\example.test\x and https:\\<hidden>@example.test\\x`, 'shown'],
  ],
  // The address is read first and hides up to its last "@". That may not take away the name by which the rest is hidden.
  'a value that holds an "@", its name in the part that an address hides': [
    ['https://example.test?access_token=hunter2@swordfish', 'https://<hidden>', 'shown'],
    [raw`C:\a\https:\example.test?access_token=hunter2@swordfish --audit`, raw`C:\a\https:\<hidden> --audit`, 'less'],
    ['https:/me:hunter2@example.test/x?access_token=hunter2@swordfish', 'https:/<hidden>', 'shown'],
    [raw`{"stderr":"Error:\nboom","password":"hunter2@swordfish"}`, raw`{"stderr":"Error:\<hidden>}`, 'less'],
    [raw`{"log":"failed:\r\n","token":"hunter2@swordfish","a":1}`, raw`{"log":"failed:\<hidden>,"a":1}`, 'less'],
    [raw`failed:\npassword=hunter2@swordfish next`, raw`failed:\<hidden> next`, 'less'],
    [raw`Env:\DB:password=hunter2@swordfish`, raw`Env:\<hidden>`, 'less'],
    ['app.env:/db:password=hunter2@swordfish', 'app.env:/<hidden>', 'less'],
    [raw`x:\Cookie:a=hunter2@b swordfish`, raw`x:\Cookie:<hidden>`, 'right'],
    [raw`run:\Cookie:a=hunter2@b swordfish`, raw`run:\<hidden>`, 'less'],
    [raw`run:\passphrase:hunter2@b swordfish`, raw`run:\<hidden>`, 'less'],
    // The name of the sign-in itself is no such name: a key's address keeps its host.
    ['https://x-access-token:hunter2@example.test/x.git', 'https://<hidden>@example.test/x.git', 'right'],
    ['run:/a?sig=hunter2@swordfish&b=1', 'run:/<hidden>&b=1', 'less'],
    ['run:/a:"--token","hunter2@swordfish"', 'run:/<hidden>', 'less'],
    [raw`run:\-u me:hunter2@b"swordfish`, raw`run:\-u me:<hidden>`, 'right'],
  ],
  'a quote that an address hides, so that the ones after it pair otherwise': [
    [raw`failed:\npassword='hunter2",\nC:\a\https:\\a@b:swordfish@localhost/x" and me:hunter2/x`, raw`failed:\<hidden>`, 'less'],
    ['run:/password="a@b hunter2" and "x@c"', 'run:/<hidden> and "x@c"', 'less'],
    [raw`run:\token='a"@b hunter2' "x"`, raw`run:\<hidden> "x"`, 'less'],
    ['"run:/me:a"password="x@b hunter2"', '"run:/<hidden>', 'less'],
  ],
  'the quote that closes an address with an "@" in its token': [
    [raw`node x --repo-root "C:\a\https:\example.test?access_token=hunter2@swordfish" --yes`, raw`node x --repo-root "C:\a\https:\<hidden>" --yes`, 'no quote'],
    ["cp 'https:/example.test?token=hunter2@swordfish' 'a b'", "cp 'https:/<hidden>' 'a b'", 'no quote'],
    ['{"a":"https:/example.test?token=hunter2@swordfish"}', '{"a":"https:/<hidden>"}', 'no quote'],
    ['"https:/example.test?token=a@hunter2" "https:/example.test?token=b@swordfish", x', '"https:/<hidden>" "https:/<hidden>", x', 'no quote'],
    ['<https:/example.test?token=hunter2@swordfish> x', '<https:/<hidden>> x', 'no quote'],
    // One that closes nothing, or that the password goes on after, tells of the value: it goes too.
    ['https:/example.test?token="hunter2@swordfish"', 'https:/<hidden>', 'right'],
    ['"https:/example.test?token="hunter2@swordfish" x', '"https:/<hidden> x', 'right'],
    ['"https:/example.test?token=a@hunter2"swordfish"', '"https:/<hidden>"', 'no quote'],
    // Behind the quote that is shown, the next secret goes as before.
    ['"https:/example.test?token=a@hunter2" --password "swordfish x"', '"https:/<hidden>" --password <hidden>', 'no quote'],
    [`node -e "x('https:/example.test?token=a@hunter2')" password=swordfish`, `node -e "x('https:/<hidden>')" password=<hidden>`, 'no quote'],
    ['"https:/example.test?token=a@hunter2""swordfish" x', '"https:/<hidden>" x', 'no quote'],
    [`"https:/example.test?token=a@hunter2'swordfish" x`, '"https:/<hidden>" x', 'no quote'],
    // The readers behind this one do not see the quote: they would pair the others another way and show the last word.
    [raw`-apikey "un:\_key=@" hunter2`, '-apikey <hidden>', 'right'],
    [raw`"Token\\\":\\\"is:/token=@" hunter2`, raw`"Token\\\":<hidden>`, 'right'],
  ],
  'digits that start a password with a "/" in it': [
    ['https://me:80hunter2/x@example.test/y', 'https://<hidden>@example.test/y', 'right'],
    ['https:/me:80hunter2/x@example.test/y', 'https:/<hidden>@example.test/y', 'shown'],
    [raw`https:\me:80hunter2\x@example.test\y`, raw`https:\<hidden>@example.test\y`, 'shown'],
    ['https:/me:80;hunter2/x@example.test/y', 'https:/<hidden>@example.test/y', 'shown'],
    ['https://me:80"hunter2/x@example.test/y', 'https://<hidden>@example.test/y', 'right'],
  ],
};

for (const [place, rows] of Object.entries(FORMS)) {
  test(`hidden: ${place}`, () => {
    assert.deepEqual(rows.map(([text]) => [text, hideSecrets(text)]), rows.map(([text, want]) => [text, want]));
    for (const [text] of rows) assert.doesNotMatch(screen(text, '/home/person'), /hunter2|swordfish/);
  });
}

test('ports, times, paths and the words of git stay as they were', () => {
  for (const text of [
    'ssh://git@example.test/me/x.git', 'ssh://git@example.test:22/me/x.git', 'git+ssh://me.too@example.test/x', "'ssh://git@example.test/x': denied",
    'iwr -Uri:https://example.test/a -Out b', 'iwr -Uri https://example.test:80/a', 'tar -czvfu a:b; date -u; git fetch -u origin a:b', 'curl -sSu me https://example.test',
    '{"a":"https://example.test","b":"me@x.test"}', '{"a":"https://example.test:8080/x","b":"me@x.test"}', raw`{\"a\":\"https://example.test/\",\"b\":\"me@x.test\"}`,
    '<https://example.test/x> me@x.test', '"https://example.test:8080" and me@x.test', '<b>https://example.test/x</b> or me@x.test',
    "fatal: unable to access 'https://example.test:': bad port, ask me@x.test", 'https://example.test:/x and me@x.test', 'http://[::1]:8080/x me@x.test',
    'error: first\n  a second line', 'user: me\n  more', 'https://example.test/x?page=1&y="a"', 'unknown option "--token" here', "'--token', then a word", '["--name","x","--tokens","y"]',
    'http://registry:8080/pkg@1.2.3', 'http://localhost:8080/~me@x.test/', 'https://example.test:80/me@x.test', 'http://build:8080/job?by=me@x.test', 'http://[::1]:80/me@x.test', 'http://build:8080/x, ask me@x.test',
    'C:/me:x@y.test', raw`C:\Users\me\node_modules\@scope\x@1.2.3\i.js:12:5`, 'file:///C:/a/node_modules/@scope/x@1/i.js:1:2', raw`ssh:\git@example.test\x`,
    raw`https:\example.test\x@1.2.3`, raw`https:\example.test:8080\x@1`, 'https:/example.test:8080/x@1.2.3', raw`https:\registry:8080\x@latest`, raw`https:\example.test\x.git and me@x.test`,
    raw`https:\example.test\x@1.2.3\i.js:1:2`, 'https://@example.test/x', raw`https:\@example.test\x`, raw`HKLM:\Software\x@y`, 'see:/home/me/x@y.test', 'git@example.test:/me/x.git', 'node:/x, ask me@x.test', raw`{"error":"failed:\n- me@x.test"}`,
    'listening on :8080 since 10:30:05', 'bind 0.0.0.0:8080: address already in use', 'curl -u me http://localhost:8080/x', 'ssh -p :22 -u',
    'sort -u\n:8080 is in use', "sh: 'sort -u': not found", 'sort -u: 10:30', 'sort -u : 8080', 'error: unknown switch -u: try --help',
    'fatal: Authentication failed for https://example.com:8080/x.git', 'error: pathspec main did not match any file(s) known to git',
    'fatal: could not read Password for https://example.com: terminal prompts disabled', 'remote: Invalid username or token.',
    'warning: could not open C:\\work\\\nfatal: C:\\new\\', 'run `toolkit env`\nthen again', 'a ^\nb `\nc',
    "error: cannot spawn askpass-token: No such file or directory\nfatal: could not read Username", 'hint: use --force-with-lease\nhint: or not',
  ]) assert.equal(hideSecrets(text), text);
  // The lines below a value that stand no further in than its name are not a part of it.
  assert.equal(hideSecrets('  token: abc\n  user: me\nnext'), '  token: <hidden>\n  user: me\nnext');
  assert.equal(hideSecrets('- token: abc\n  user: me'), '- token: <hidden>\n  user: me');
  // One word after such a name is hidden, as before, and what git says after it stays.
  assert.equal(hideSecrets('git-askpass: fatal: could not read'), 'git-askpass: <hidden> could not read');
  assert.equal(hideSecrets('unknown option --token\nusage: git clone'), 'unknown option --token\n<hidden> git clone');
  assert.equal(hideSecrets('token: `abc`\nfatal: not a repository'), 'token: <hidden>\nfatal: not a repository');
});

const printed = (run) => {
  const lines = [];
  const { log } = console;
  console.log = (line = '') => lines.push(String(line));
  try { run(); } finally { console.log = log; }
  return lines.join('\n');
};

test("each place where setup prints another program's words, or the address of its source, hides what is secret", () => {
  const said = 'git fetch failed with exit code 128: curl -u :hunter2 https://swordfish@example.com/x.git\nfatal: denied';
  const shown = 'git fetch failed with exit code 128: curl -u :<hidden> https://<hidden>@example.com/x.git\nfatal: denied';
  const ends = (error) => { const lines = []; reportSetupError(error, (line) => lines.push(line)); return lines.join('\n'); };
  assert.equal(ends(new Error(said)), `FAIL: ${shown}`);
  assert.equal(ends(new SetupStepError('A setup step failed.', said)), `FAIL: A setup step failed.\n${shown}`);
  assert.equal(ends(new Error(`Selected helper setting remains unapplied. ${said}`)), `SETUP PAUSED: Selected helper setting remains unapplied. ${shown}`);

  const plan = JSON.stringify(core.setupPlan({ repoRemote: 'https://hunter2@example.com/x.git', repoRoot: path.join(tmpRoot(), 'source') }));
  assert.doesNotMatch(plan, /hunter2/);
  assert.ok(plan.includes('https://<hidden>@example.com/x.git'));

  const held = printed(() => core.runCodexHelperAgents({ retire() { throw new Error(said); } }));
  assert.ok(held.includes(shown), held);

  const lock = { run: () => { throw new Error(said); } };
  assert.equal(core.installOfficialN8nSkills({ setupChoices: {} }, {}, null, lock), `not copied (${shown}).`);

  const codex = defineCodexSetup({ setupGlobalRules: () => ({ refresh() { throw new Error(said); } }) });
  const rules = printed(() => codex.runCodexGlobalRules({}));
  assert.ok(rules.includes('curl -u :<hidden> https://<hidden>@example.com/x.git'), rules);
  assert.doesNotMatch(rules, /hunter2|swordfish/);
});

// Addresses that carry a password or token: [the address, as setup shows it]. Main showed each of them whole.
const ADDRESSES = [
  ['https://hunter2:swordfish@127.0.0.1:9/x.git', 'https://<hidden>@127.0.0.1:9/x.git'],
  ['https://swordfish@127.0.0.1:9/x.git', 'https://<hidden>@127.0.0.1:9/x.git'],
  ['https://:swordfish@127.0.0.1:9/x.git', 'https://<hidden>@127.0.0.1:9/x.git'],
  ['https://127.0.0.1:9/x.git?token=swordfish', 'https://127.0.0.1:9/x.git?token=<hidden>'],
];
const SAID_HIDDEN = '\nSetup hides a sign-in or token above. Put the real one where <hidden> stands.';

async function printedBy(work) {
  const lines = [];
  const { log, error } = console;
  console.log = console.error = (line = '') => lines.push(String(line));
  try { await work(); } finally { Object.assign(console, { log, error }); }
  return lines.join('\n');
}

test('with no copy of Toolkit yet, the clone line and its failure hide the password in the address', async () => {
  // A closed port of this computer: git fails at once and nothing leaves it.
  const kept = { ...process.env };
  const home = tmpRoot();
  Object.assign(process.env, { USERPROFILE: home, HOME: home, GIT_CONFIG_GLOBAL: path.join(home, 'none'), GIT_CONFIG_NOSYSTEM: '1', GIT_TERMINAL_PROMPT: '0' });
  try {
    for (const [address, shown] of ADDRESSES) {
      const args = core.parseArgs(['--execute', '--host', 'codex', '--repo-root', path.join(home, 'managed'), '--repo-remote', address]);
      let failure = null;
      const text = await printedBy(() => {
        try { core.verifyAndUpdateTrustedRepo(args, []); } catch (error) { failure = error; reportSetupError(error); }
      });
      assert.ok(failure, 'the clone worked');
      assert.ok(text.includes(`==> git clone --branch main ${shown} `), text);
      assert.match(text, /FAIL: git clone/);
      assert.doesNotMatch(text, /hunter2|swordfish/);
    }
  } finally {
    for (const name of Object.keys(process.env)) if (!(name in kept)) delete process.env[name];
    Object.assign(process.env, kept);
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('the two commands setup prints to run it again hide the password in the address, and say so', async () => {
  const gitBash = { blocker: ({ rerun }) => `On a yes, run this: ${rerun}` };
  const start = (argv, environment) => printedBy(() => core.main([...argv, '--host', 'codex'], { gitBash, environment, platform: 'win32' }));
  for (const [address, shown] of ADDRESSES) {
    for (const given of [['--repo-remote', address], [`--repo-remote=${address}`]]) {
      for (const environment of [{ CLAUDECODE: '1' }, {}]) {
        const text = await start(['--execute', ...given], environment);
        assert.ok(text.includes(shown), text);
        assert.doesNotMatch(text, /hunter2|swordfish/);
        assert.ok(text.endsWith(SAID_HIDDEN), text);
      }
    }
  }
  // A closing quote stays, so the command still runs.
  const quoted = await start(['--execute', '--repo-remote', 'https://example.test/x.git?access_token=swordfish'], {});
  assert.ok(quoted.includes('--repo-remote "https://example.test/x.git?access_token=<hidden>" --host codex'), quoted);
  assert.ok(quoted.endsWith(SAID_HIDDEN), quoted);
  // A plain user name of ssh is no secret, and setup does not say that it hid one.
  const ssh = await start(['--execute', '--repo-remote', 'ssh://git@example.test/me/x.git'], {});
  assert.ok(ssh.includes('ssh://git@example.test/me/x.git'), ssh);
  assert.doesNotMatch(ssh, /hidden|hides/);
  // Without a password the command stays as it is, to run as printed.
  const plain = await start(['--execute', '--repo-remote', 'https://example.com:8443/x.git', '--repo-root', 'C:/my toolkit', '--codex-cli', 'C:/a b/codex.cmd'], {});
  assert.ok(plain.includes('--execute --repo-remote https://example.com:8443/x.git --repo-root "C:/my toolkit" --codex-cli "C:/a b/codex.cmd" --host codex'), plain);
  assert.doesNotMatch(plain, /hidden/);
});

test('the line above each command setup runs hides what is secret, and every such line of its own stays as it is', async () => {
  const shownFor = (label, options = {}) => printedBy(() => core.runCommand(label, process.execPath, ['-e', ''], { capture: true, ...options }));
  for (const [label, shown] of [
    ['git switch token=swordfish', 'git switch token=<hidden>'],
    ['git clone https://a:hunter2@example.com/a https://b:swordfish@example.com/b', 'git clone https://<hidden>@example.com/a https://<hidden>@example.com/b'],
  ]) assert.equal((await shownFor(label)).split('\n')[1], `==> ${shown}`);
  assert.equal(await shownFor('git clone https://a:hunter2@example.com/a', { quiet: true }), '');
  // The lines as the source has them, with plain values in them.
  const source = fs.readFileSync(path.join(__dirname, '..', 'scripts', 'setup-toolkit-core.cjs'), 'utf8');
  const labels = [...source.matchAll(/['`]((?:git|node) [^'`\r\n]*)['`]/g)].map(([, label]) => label.replace(/\$\{[^}]*\}/g, 'main'));
  assert.ok(labels.includes('git fetch origin main'), labels.join('\n'));
  assert.ok(labels.includes('git clone --branch main main main'), labels.join('\n'));
  for (const label of labels) assert.equal(hideSecrets(label), label);
});

test('a colour code that leaves a text is not said to be a secret', () => {
  const red = (text) => `${String.fromCharCode(27)}[31m${text}${String.fromCharCode(27)}[0m`;
  assert.equal(holdsSecret(red('text')), false);
  assert.equal(holdsSecret('token=<hidden>'), false);
  for (const text of [red('token=hunter2'), 'https://me:hunter2@example.test', 'a\n--token hunter2', 'token=<hidden> --password hunter2']) assert.equal(holdsSecret(text), true, text);
});

// [data, what is shown]. A text on its own does not say that it is a password: its name, or the option before it, does.
const DATA = [
  [{ a: ['x https://me:hunter2@example.test/y', 5, null, true] }, { a: ['x https://<hidden>@example.test/y', 5, null, true] }],
  [{ env: { API_TOKEN: 'hunter2', PORT: '8080' } }, { env: { API_TOKEN: '<hidden>', PORT: '8080' } }],
  [{ password: 8412, credentials: { user: 'swordfish', list: ['hunter2'] } }, { password: '<hidden>', credentials: { user: '<hidden>', list: ['<hidden>'] } }],
  [{ args: ['--token', 'hunter2', '-u', 'me:swordfish', '-x', '--name', 'me'] }, { args: ['--token', '<hidden>', '-u', '<hidden>', '-x', '--name', 'me'] }],
  [{ args: ['--token', '-hunter2', '-x', 'a', '--password', '--swordfish'] }, { args: ['--token', '<hidden>', '-x', 'a', '--password', '<hidden>'] }],
  [[{ name: 'API_TOKEN', value: 'hunter2' }, { key: 'password', value: 'swordfish' }, { name: 'PORT', value: '8080' }], [{ name: 'API_TOKEN', value: '<hidden>' }, { key: 'password', value: '<hidden>' }, { name: 'PORT', value: '8080' }]],
  [{ args: ['--password', 'hunter2', '--password', 'swordfish'] }, { args: ['--password', '<hidden>', '--password', '<hidden>'] }],
  [{ args: ['--token', 8412, '--port', 8080] }, { args: ['--token', '<hidden>', '--port', 8080] }],
  [{ name: 'Authorization', value: ['hunter2'], at: new Date(0) }, { name: 'Authorization', value: ['<hidden>'], at: '1970-01-01T00:00:00.000Z' }],
  [{ token: { a: { b: 'hunter2' } }, list: [['--secret', 'swordfish']] }, { token: { a: { b: '<hidden>' } }, list: [['--secret', '<hidden>']] }],
  [{ args: ['-H', 'Authorization: Bearer hunter2', 'last'] }, { args: ['-H', 'Authorization: <hidden>', 'last'] }],
  [{ 'https://me:hunter2@example.test': { token: '', secret: false, key: 'k', monkey: 'm' } }, { 'https://<hidden>@example.test': { token: '', secret: false, key: 'k', monkey: 'm' } }],
  ['token=hunter2', 'token=<hidden>'],
  [undefined, undefined],
];

test('in data, a value goes by its name and by the option before it', () => {
  for (const [data, shown] of DATA) assert.deepEqual(hideInData(data), shown);
  const lines = [];
  const { log, warn, error } = console;
  console.log = console.warn = console.error = (line) => lines.push(line);
  try { say.json({ token: 'hunter2' }, 0); say.log('--token hunter2'); say.warn('--token hunter2'); say.error('--token hunter2'); say.log(); }
  finally { Object.assign(console, { log, warn, error }); }
  assert.deepEqual(lines, ['{"token":"<hidden>"}', ...Array(3).fill('--token <hidden>'), '']);
});

// The removal's own screen refused these shapes before it used the one reader. Each is put together here, so that no
// scanner takes this file for a leak.
test('each shape of a key that programme records refuse is hidden, also at another length', () => {
  const body = (length) => 'aB3xY9'.repeat(20).slice(0, length);
  const key = (kind) => `-----BEGIN ${kind}PRIVATE ${'KEY-----'}`;
  const jwt = (length) => `eyJ${body(length)}.eyJ${body(length)}.${body(length)}`;
  const made = {
    'GitHub token': [`ghp_${body(20)}`, `ghs_${body(36)} ghp_${body(20)}`, `github_pat_${body(22)}`, `x=(ghu_${body(20)}`],
    'API key': [`sk-${body(20)}`, `rk-live-${body(20)} sk-${body(20)}`, `sk-ant-${body(20)}-_`, `a/rk-${body(24)}`],
    'AWS access key': ['AKIA', 'ASIA', 'a AKIA', '(AKIA'].map((start, index) => `${start}${'ABCD123'.repeat(3).slice(0, 15)}${index}`),
    'Slack token': [`xoxb-${body(10)}`, `xoxs-1-2-${body(10)} xoxb-${body(10)}`, `xoxa-${body(12)}`, `"xoxr-${body(11)}`],
    'Google API key': [`AIza${body(35)}`, `AIza${body(40)}`, `k AIza${body(34)}- AIza${body(35)}`, `?q=AIza${body(35)}&x`],
    'private key': [`${key('')}\n${body(30)}`, `${key('RSA ')}${body(30)}`, `x ${key(' ')}${body(9)}`, `${key('')} ${key('EC ')}${body(9)}`],
    'JSON web token': [jwt(10), `x.${jwt(12)} ${jwt(10)}`, `t:${jwt(40)}`, `${jwt(10)}.${body(5)}`],
    'bearer token': [`Bearer ${body(20)}`, `bearer\n${body(20)}`, `Bearer  ${body(18)}~+/-`, `Bearer ${body(20)} BEARER\t${body(19)}-x`],
  };
  assert.deepEqual(Object.keys(made).sort(), SECRET_SHAPES.map(([name]) => name).sort());
  for (const [name, shape] of SECRET_SHAPES) {
    for (const text of made[name]) {
      assert.match(text, shape);
      assert.doesNotMatch(hideSecrets(text), new RegExp(`${shape.source}|aB3xY|ABCD123`, shape.flags), `${name}: ${hideSecrets(text)}`);
    }
  }
});

test('a long text is read in time', () => {
  // A reader that looks along the whole line for every value takes from seconds to minutes for each of these.
  const started = process.cpuUsage();
  for (const text of ['token=a"b '.repeat(8000), "token='a\\'b ".repeat(8000), 'https://a:b","'.repeat(8000), `${'https://a:80/'.repeat(20000)}@x`, `${'ab:\\a:80\\'.repeat(20000)}@x`, `https:/a.b${'"'.repeat(60000)}x@y`, `${'https://a.b/'.repeat(8000)}@`, 'password: a\n  b\n'.repeat(8000),
    JSON.stringify(Array.from({ length: 4000 }, (_, index) => ({ a: `https://example.test/${index}`, b: 'me@x.test', token: `x'y${index}` })))]) hideSecrets(text);
  const { user } = process.cpuUsage(started);
  assert.ok(user < 20e6, `${user / 1e6} s of processor time`);
});

test('the time for a line full of addresses grows in step with its length', () => {
  // Each address looks at the same "@" and host behind them all. The best of three, as others use the computer too.
  const taken = (text) => Math.min(...[1, 2, 3].map(() => { const started = process.cpuUsage(); hideSecrets(text); return process.cpuUsage(started).user / 1e6; }));
  for (const [address, before] of [['ab:/u:1/', ''], ['https://u:1/', ''], ['ab:\\u:1\\', ''], ['ab:/u:1/ ', ''], ['ab:/u:1/', '?token=']]) {
    const line = (length) => `${address.repeat(length / address.length)}${before}@${'a.'.repeat(length / 2)}_`;
    const [short, long] = [taken(line(25000)), taken(line(100000))];
    assert.ok(long < 8 * short + 0.3, `${address}: ${short} s, and ${long} s for four times the text`);
  }
});
