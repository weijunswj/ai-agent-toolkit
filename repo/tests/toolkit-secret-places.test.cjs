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
const setup = require('./toolkit-setup-test-support.cjs');
const bridge = require('../scripts/toolkit-local-bridge.cjs');
const { REPO_ERRORS } = require('../scripts/toolkit-update-report-causes.cjs');
const { hideSecrets } = require('../scripts/toolkit-secret-words.cjs');
const { AGENT_HOST_MARKER_NAMES } = require('../scripts/agent-host-markers.cjs');

const ADDRESS = 'https://me:hunter2@example.test/x.git?access_token=swordfish';
const SHOWN = 'https://<hidden>@example.test/x.git?access_token=<hidden>';
const SECRET = /hunter2|swordfish/;
const script = (name) => path.join(repoRoot, 'repo', 'scripts', name);

function node(file, args, env, cwd = repoRoot) {
  const result = spawnSync(process.execPath, [file, ...args], { cwd, encoding: 'utf8', env: { ...process.env, ...env }, timeout: 60000 });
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

// ---- an address typed where a folder belongs -------------------------------------------------------

// A path reader leaves one slash of its "https://", on Windows a backslash, which JSON doubles.
const FOLDERS = [ADDRESS, 'https:///hunter2@example.test/x.git', 'ssh://git:hunter2@example.test/x.git', 'https://me:80/hunter2@example.test:8080/x.git'];
const AS_FOLDER = /(?:https|ssh):(?:\/|\\{1,4})<hidden>@example\.test/;

// Setup stops when the app that started it is not the one of --host, and tests run inside both.
const NO_APP = Object.fromEntries(AGENT_HOST_MARKER_NAMES.map((name) => [name, '']));

for (const [host, cli] of [['codex', '--codex-cli'], ['claude-code', '--claude-cli']]) {
  for (const form of ['plain', '--json']) {
    test(`setup's plan for ${host}, ${form}, hides the password of an address given as --repo-root or --repo-branch`, () => {
      const root = tmpRoot();
      const env = isolatedHomeEnv(root, { ...NO_APP, CODEX_HOME: path.join(root, '.codex'), CLAUDE_CONFIG_DIR: path.join(root, '.claude') });
      const plan = (folder, ...more) => {
        const { status, said } = node(script('setup-toolkit.cjs'), ['--plan', ...(form === 'plain' ? [] : [form]), '--host', host, cli, path.join(root, 'none'), '--repo-root', folder, ...more], env);
        assert.equal(status, 0, said);
        return said;
      };
      const said = plan(ADDRESS);
      assert.match(said, AS_FOLDER);
      assert.ok(!SECRET.test(said), said.split('\n').filter((line) => SECRET.test(line)).join('\n'));
      // The branch stands on lines of its own, and in the commands.
      const branch = plan(path.join(root, 'source'), '--repo-branch', ADDRESS);
      assert.ok(branch.split(SHOWN).length > 3, branch);
      assert.doesNotMatch(branch, SECRET);
      // A folder that is one is shown whole.
      assert.doesNotMatch(plan(path.join(root, 'source')), /<hidden>/);
    });
  }
}

for (const folder of FOLDERS) test(`a setup run hides the password of --repo-root ${folder} in its warning and its failure`, () => {
  const root = tmpRoot();
  // The warning comes when Toolkit's folder is on another branch, which this one says.
  const branch = path.join(root, 'branch');
  fs.mkdirSync(branch);
  git(branch, ['init', '-b', 'work']);
  const env = isolatedHomeEnv(root, { ...NO_APP, PATH: process.env.PATH, GIT_DIR: path.join(branch, '.git'), CLAUDE_CONFIG_DIR: path.join(root, '.claude'), AI_AGENT_TOOLKIT_CONTROL_ROOT: path.join(root, 'control') });
  const failed = node(script('setup-toolkit.cjs'), ['--execute', '--yes-recommended', '--host', 'claude-code', '--claude-cli', path.join(root, 'none'), '--repo-remote', path.join(root, 'no-copy'), '--repo-root', folder], env, root);
  assert.equal(failed.status, 1, failed.said);
  assert.match(failed.stderr, /^WARNING: .* on work, not main\..*<hidden>@example\.test/m);
  assert.match(failed.stderr, /^FAIL: .*<hidden>@example\.test/m);
  assert.doesNotMatch(failed.said, SECRET);
});

test('a setup run hides a token in the name of its branch, in the summary too', () => {
  const root = tmpRoot();
  const branch = 'token=hunter2'; // no address can name a branch in Git
  const { origin, setupRepo } = setup.createGitBackedSetupRepo(root);
  const own = path.join(root, 'own'); // the clone setup is started from, which the summary has a line for
  git(root, ['clone', '--branch', 'main', origin, own]);
  fs.writeFileSync(path.join(own, 'repo', 'scripts', 'setup-toolkit.cjs'), ''); // by which setup knows a clone of Toolkit
  git(setupRepo, ['checkout', '-b', branch]);
  git(setupRepo, ['push', '-u', 'origin', branch]);
  const done = setup.run(['--execute', '--repo-root', setupRepo, '--repo-remote', origin, '--repo-branch', branch, '--yes-recommended', '--skip-codex-plugin-auto-refresh'], { env: { ...setup.isolatedHomeEnv(root), AI_AGENT_TOOLKIT_SETUP_START_FOLDER: own }, timeout: 300000 });
  assert.equal(done.status, 0, `${done.stdout}${done.stderr}`);
  const summary = done.stdout.split('# setup toolkit final summary')[1];
  assert.match(summary, /^Managed checkout branch: token=<hidden>$/m);
  assert.match(summary, /^Your local Toolkit clone: not updated: your local clone is on main, not token=<hidden>$/m);
  assert.doesNotMatch(done.stdout + done.stderr, SECRET);
});

for (const folder of ['https://example.test?access_token=hunter2@swordfish', 'https://me:hunter2@example.test/x.git?access_token=hunter2@swordfish', 'https:///example.test/x.git#token=hunter2@swordfish', 'ssh://example.test/x?password=hunter2@swordfish@x']) test(`the updater and setup hide a token with an "@" in it: ${folder}`, () => {
  const root = tmpRoot();
  const start = (args) => run(args, { env: isolatedHomeEnv(root), cwd: root });
  const refused = start(['--hub', path.join(root, 'hub'), '--repo-path', folder, '--audit']);
  assert.match(refused.stderr, /^FAIL: configured Toolkit repo_path does not contain skills\/: .*<hidden>/);
  const audit = start(['--hub', folder, '--audit']);
  assert.match(JSON.parse(audit.stdout).hub_path, /<hidden>/);
  const plan = node(script('setup-toolkit.cjs'), ['--plan', '--host', 'codex', '--codex-cli', path.join(root, 'none'), '--repo-root', folder], isolatedHomeEnv(root, NO_APP));
  assert.equal(plan.status, 0, plan.said);
  assert.match(plan.said, /<hidden>/);
  // Each command it prints can be run: every quote in it closes.
  const commands = plan.said.split(/\r?\n/).filter((line) => /^ {2}(?:node|git) /.test(line));
  assert.ok(commands.some((line) => line.includes('<hidden>')), plan.said);
  assert.deepEqual(commands.filter((line) => line.replaceAll('\\"', '').split('"').length % 2 === 0), []);
  assert.doesNotMatch(refused.stdout + refused.stderr + audit.stdout + audit.stderr + plan.said, SECRET);
});

for (const folder of FOLDERS) test(`the updater hides the password of ${folder} given as --repo-path or --hub`, () => {
  const root = tmpRoot();
  const start = (args) => run(args, { env: isolatedHomeEnv(root), cwd: root });
  const refused = start(['--hub', path.join(root, 'hub'), '--repo-path', folder, '--audit']);
  assert.equal(refused.status, 1, refused.stdout);
  assert.match(refused.stderr, /^FAIL: configured Toolkit repo_path does not contain skills\/: .*<hidden>@example\.test/);
  const audit = start(['--hub', folder, '--audit']);
  assert.equal(audit.status, 0, audit.stderr);
  assert.match(JSON.parse(audit.stdout).hub_path, AS_FOLDER);
  assert.doesNotMatch(refused.stdout + refused.stderr + audit.stdout + audit.stderr, SECRET);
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
