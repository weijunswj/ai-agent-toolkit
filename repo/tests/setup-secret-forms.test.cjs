'use strict';

// No password or token shows in setup's own text, however it is written. Each value here is made up.
// The rows are a break list: per place where the hiding code stops, skips or lets something through, inputs that meet
// its condition and must still be hidden. place: that rule. main: what the code before it did with the same text,
// 'shown' (a part of the value stayed), or 'right'.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const core = require('../scripts/setup-toolkit-core.cjs');
const { hideSecrets, screen, reportSetupError, SetupStepError } = require('../scripts/setup-after-questions.cjs');
const { defineCodexSetup } = require('../scripts/setup-core-codex.cjs');
const { tmpRoot } = require('./toolkit-setup-test-support.cjs');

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
  "git's own first words, when they name a value": [
    ['{"secret": {"error": "hunter2"}}', '{"secret": <hidden>}', 'shown'],
    ['secret:\n  error: hunter2\nnext', 'secret:\n  <hidden>\nnext', 'shown'],
    ['secret: "warning": hunter2 next', 'secret: <hidden> next', 'shown'],
    ['password: hint=hunter2 next', 'password: <hidden> next', 'right'],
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
    'listening on :8080 since 10:30:05', 'bind 0.0.0.0:8080: address already in use', 'curl -u me http://localhost:8080/x', 'ssh -p :22 -u',
    'sort -u\n:8080 is in use', "sh: 'sort -u': not found", 'sort -u: 10:30', 'sort -u : 8080', 'error: unknown switch -u: try --help',
    'fatal: Authentication failed for https://example.com:8080/x.git', 'error: pathspec main did not match any file(s) known to git',
    'fatal: could not read Password for https://example.com: terminal prompts disabled', 'remote: Invalid username or token.',
    'warning: could not open C:\\work\\\nfatal: C:\\new\\', 'run `toolkit env`\nthen again', 'a ^\nb `\nc',
    "error: cannot spawn askpass-token: No such file or directory\nfatal: could not read Username", 'hint: use --force-with-lease\nhint: or not',
  ]) assert.equal(hideSecrets(text), text);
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
