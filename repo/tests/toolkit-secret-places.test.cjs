'use strict';
require('./toolkit-test-temp-guard.cjs'); // private temp; fails if real update reports appear

// Each place where a setup helper, the background updater or a part they call prints, saves or reports a text, run as
// a person or an app runs it. The passwords are made up, and every run has a home folder of its own.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { run, isolatedHomeEnv, readJson, writeJson, git, createRepoAutoUpdateFixture, readLatestReport, repoRoot, tmpRoot } = require('./support/toolkit-local-bridge-fixture.cjs');
const bridge = require('../scripts/toolkit-local-bridge.cjs');
const { REPO_ERRORS } = require('../scripts/toolkit-update-report-causes.cjs');
const { hideSecrets } = require('../scripts/toolkit-secret-words.cjs');

const ADDRESS = 'https://me:hunter2@example.test/x.git?access_token=swordfish';
const SHOWN = 'https://<hidden>@example.test/x.git?access_token=<hidden>';
const SECRET = /hunter2|swordfish/;
const script = (name) => path.join(repoRoot, 'repo', 'scripts', name);

function node(file, args, env) {
  const result = spawnSync(process.execPath, [file, ...args], { cwd: repoRoot, encoding: 'utf8', env: { ...process.env, ...env }, timeout: 60000 });
  return { ...result, said: `${result.stdout}${result.stderr}` };
}

// ---- the plugin helpers, run by hand ---------------------------------------------------------------

const HELPERS = [
  { app: 'Codex', file: script('setup-codex-toolkit-plugin.cjs'), cli: '--codex-cli' },
  { app: 'Claude Code', file: script('setup-claude-toolkit-plugin.cjs'), cli: '--claude-cli' },
];

for (const { app, file, cli } of HELPERS) {
  test(`the ${app} plugin helper run by hand hides a password in its own errors and in the app's words`, () => {
    const root = tmpRoot();
    const env = isolatedHomeEnv(root, { CODEX_HOME: path.join(root, '.codex'), CLAUDE_CONFIG_DIR: path.join(root, '.claude'), PATHEXT: '' });
    const wrong = node(file, [`--${ADDRESS}`], env);
    assert.equal(wrong.status, 2, wrong.said);
    assert.ok(wrong.stderr.startsWith(`Unknown argument: --${SHOWN}\n`), wrong.said);
    // An app that names the address it could not reach, on a line of its own and in a command.
    const failing = path.join(root, 'failing-app.cjs');
    fs.writeFileSync(failing, `process.stderr.write(${JSON.stringify(`fatal: unable to access '${ADDRESS}/': denied\ncurl -sSu me:swordfish`)}); process.exitCode = 9;\n`);
    const failed = node(file, ['--verify', cli, failing], env);
    assert.notEqual(failed.status, 0, failed.said);
    assert.match(failed.said, /https:\/\/<hidden>@example\.test/);
    assert.doesNotMatch(wrong.said + failed.said, SECRET);
    // What it says when nothing is secret stays as it is.
    const usage = node(file, ['--help'], env);
    assert.equal(usage.status, 0, usage.said);
    assert.doesNotMatch(usage.said, /<hidden>/);
  });
}

// ---- the background updater -----------------------------------------------------------------------

function updater() {
  const fixture = createRepoAutoUpdateFixture();
  const hub = path.join(fixture.root, 'hub', 'current');
  const env = isolatedHomeEnv(fixture.root, { PATH: process.env.PATH });
  const start = (args) => run(['--hub', hub, ...args], { env });
  return { ...fixture, hub, start, state: () => readJson(path.join(hub, 'state.json')) };
}

test('the updater works with an address that holds a password, and shows it nowhere', () => {
  const { hub, repo, start, state } = updater();
  const bind = ['--repo-path', repo, '--repo-remote', ADDRESS];

  const dry = start(bind);
  assert.equal(dry.status, 0, dry.stderr);
  assert.equal(JSON.parse(dry.stdout).repo_auto_update.repo_remote, SHOWN);
  assert.equal(fs.existsSync(path.join(hub, 'state.json')), false);

  const written = start([...bind, '--audit', '--write']);
  assert.equal(written.status, 0, written.stderr);
  // Its own file holds the real address, which it compares with the one Git has.
  assert.equal(state().repo_remote, ADDRESS);

  const audit = start(['--audit']);
  assert.equal(JSON.parse(audit.stdout).repo_auto_update.repo_remote, SHOWN);

  // The checkout has another address, so the update stops, and says which one it looked for.
  const hook = start(['--hook', '--sync-enabled', '--write', '--sync-source', 'codex-plugin']);
  assert.equal(hook.status, 0, hook.stderr);
  const report = readLatestReport(hub).text;
  assert.ok(report.includes(`does not match configured Toolkit repo remote: ${SHOWN}`), report);
  const saved = state();
  assert.equal(saved.last_repo_update_error, REPO_ERRORS.REMOTE_MISMATCH);
  assert.equal(saved.repo_remote, ADDRESS);
  assert.doesNotMatch(JSON.stringify({ ...saved, repo_remote: '' }), SECRET);

  // With reports off the session start says it itself.
  writeJson(path.join(hub, 'state.json'), { ...saved, update_report_enabled: false });
  const said = start(['--hook', '--sync-enabled', '--write', '--sync-source', 'codex-plugin']);
  assert.ok(said.stdout.includes(`origin remote does not match configured Toolkit repo remote: ${SHOWN}`), said.stdout);
  assert.doesNotMatch([dry, written, audit, hook, said].map((result) => result.stdout + result.stderr).join('\n') + report, SECRET);

  // Git knows the address too, and fetches from the copy on this computer: the update goes through.
  git(repo, ['remote', 'set-url', '--add', 'origin', ADDRESS]);
  git(repo, ['checkout', '-b', 'feature-work']);
  writeJson(path.join(hub, 'state.json'), saved);
  const same = start(['--hook', '--sync-enabled', '--write', '--sync-source', 'codex-plugin']);
  assert.equal(state().last_repo_update_status, 'up-to-date', same.stdout + same.stderr);
  const done = readLatestReport(hub).text;
  assert.ok(done.includes(`- Configured remote: \`${SHOWN}\``), done);
  assert.doesNotMatch(same.stdout + same.stderr + done + JSON.stringify({ ...state(), repo_remote: '' }), SECRET);
});

test("an older record's error text loses its password the next time the updater writes", () => {
  const { hub, repo, origin, start, state } = updater();
  assert.equal(start(['--repo-path', repo, '--repo-remote', origin, '--write']).status, 0);
  writeJson(path.join(hub, 'state.json'), { ...state(), last_repo_update_error: `failed: ${ADDRESS}` });
  const audit = start(['--audit']);
  assert.equal(JSON.parse(audit.stdout).repo_auto_update.error, `failed: ${SHOWN}`);
  assert.equal(start(['--enable-auto-sync', '--write']).status, 0);
  assert.equal(state().last_repo_update_error, `failed: ${SHOWN}`);
});

test('the updater refuses a wrong argument without showing the password in it', () => {
  const refused = run([`--${ADDRESS}`], { env: isolatedHomeEnv(tmpRoot()) });
  assert.equal(refused.status, 1);
  assert.match(refused.stderr, /^FAIL: .*https:\/\/<hidden>@example\.test/);
  assert.doesNotMatch(refused.stdout + refused.stderr, SECRET);
});

test('data with nothing secret in it is reported as it is', () => {
  const { hub, repo, origin, start } = updater();
  const audit = JSON.parse(start(['--repo-path', repo, '--repo-remote', origin]).stdout);
  assert.equal(audit.repo_auto_update.repo_remote, origin);
  assert.equal(audit.repo_auto_update.repo_path, repo);
  assert.equal(audit.hub_path, hub);
  assert.doesNotMatch(JSON.stringify(audit), /<hidden>/);
  // The causes of a report are found by these exact words.
  for (const error of Object.values(REPO_ERRORS)) if (typeof error === 'string') assert.equal(hideSecrets(error), error);
  assert.equal(bridge.sanitizeOutputMessage(`${ADDRESS} at C:\\Users\\me\\x.txt: bad`), `${SHOWN} at <private-path>: bad`);
});

// ---- a text cut to a length is hidden first --------------------------------------------------------

test('a password that the cut would part from its "@" is hidden before the cut', () => {
  const { cleanError } = require('../scripts/codex-delegation-common.cjs');
  // Cut first, the "@" is gone and the password is no longer known as one.
  const said = new Error(`${'x'.repeat(262)} https://me:hunter2swordfish${'y'.repeat(20)}@example.test/x.git`);
  const shown = cleanError(said);
  assert.ok(shown.length <= 300, String(shown.length));
  assert.match(shown, / https:\/\/<hidden>@/);
  assert.doesNotMatch(shown, SECRET);

  const removal = require('../scripts/toolkit-remove.cjs');
  const part = { key: 'broken', title: 'Broken part', plan() { throw said; }, apply() {} };
  assert.doesNotMatch(removal.describePlan(new removal.ToolkitRemoval({ parts: [part] }).plan()).join('\n'), SECRET);

  const { PermissionLinesPart } = require('../scripts/toolkit-remove-parts.cjs');
  const [held] = new PermissionLinesPart({ home: tmpRoot(), preview() { throw said; } }).plan();
  assert.match(held.detail, /^could not be read \(x+ https:\/\/<hidden>@/);
  assert.doesNotMatch(held.detail, SECRET);
});

test('the staging records of the updater hide a password in what the system says of a file', () => {
  const staging = require('../scripts/toolkit-staging-generations.cjs');
  // A record that is broken JSON is quoted in the reason that the record could not be read.
  const parent = tmpRoot();
  fs.writeFileSync(path.join(parent, '.toolkit-staging-generation-00000000-0000-4000-8000-000000000000.json'), 'token=hunter2');
  const audit = JSON.stringify(staging.auditOwnedStaging([parent]));
  assert.match(audit, /malformed|indeterminate/);
  assert.doesNotMatch(audit, SECRET);
});

test('the end that is kept of a long Codex error starts with a whole line', async () => {
  const { runAppServerRequest } = require('../scripts/codex-app-server.cjs');
  const root = tmpRoot();
  const fake = path.join(root, 'codex.cjs');
  const saidBy = async (code) => {
    fs.writeFileSync(fake, `const say = (text) => process.stderr.write(text); process.exitCode = 3; ${code}\n`);
    const error = await runAppServerRequest(fake, root, { method: 'x/y', params: {} }, { timeoutMs: 30000 }).then(() => null, (failure) => failure);
    assert.ok(error, 'the request failed');
    assert.equal(error.hostText, error.message.split('exited 3: ')[1]);
    return error.hostText;
  };
  assert.equal(await saidBy("say('a line\\nand another\\n');"), 'a line\nand another');
  // The kept end would start inside the password.
  assert.equal(await saidBy("say('https://me:hunter2' + 'y'.repeat(16370) + '@example.test\\nlast line\\n');"), 'last line');
  // The rest of a line that was cut comes later.
  assert.equal(await saidBy("say('https://me:' + 'y'.repeat(17000)); setTimeout(() => say('hunter2@example.test\\nlast line\\n'), 300);"), 'last line');
  assert.equal(await saidBy("say('https://me:' + 'y'.repeat(17000) + 'hunter2@example.test');"), 'its last line is too long to show');
});
