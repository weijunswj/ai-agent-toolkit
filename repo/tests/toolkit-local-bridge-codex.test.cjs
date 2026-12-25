'use strict';
require('./toolkit-test-temp-guard.cjs'); // private temp; fails if real update reports appear

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const {
  sourceHelperHookCommand,
  windowsSessionStartCommand,
  windowsHelperHookCommand,
  windowsCheckpointHookCommand,
  verifyInstalledCacheFreshness
} = require('../scripts/setup-codex-toolkit-plugin.cjs');
const { CodexSetupRefusal } = require('../scripts/codex-setup-refusals.cjs');
const {
  repoRoot,
  expectedBridgeVersion,
  tmpRoot,
  run,
  isolatedHomeEnv,
  readJson,
  git,
  writeFile,
  writeDisabledHookHub,
  completeCoreCacheFixture,
  createMinimalToolkitSource,
  readLatestReport,
  commitAll,
  createRepoAutoUpdateFixture,
  currentCommit,
  script
} = require('./support/toolkit-local-bridge-fixture.cjs');
const { spawnSync } = require('node:child_process');

function writeCodexPluginRefreshFixture(repoPath) {
  writeFile(path.join(repoPath, '.codex-plugin', 'plugin.json'), JSON.stringify({
    name: 'ai-agent-toolkit',
    version: expectedBridgeVersion,
    hooks: './.codex-plugin/hooks/hooks.json'
  }, null, 2));
  writeFile(path.join(repoPath, '.codex-plugin', 'assets', 'fixture.txt'), 'fixture asset\n');
  // The real source hooks, so the fixture keeps up with every hook the plugin ships.
  writeFile(path.join(repoPath, '.codex-plugin', 'hooks', 'hooks.json'), fs.readFileSync(path.join(repoRoot, '.codex-plugin', 'hooks', 'hooks.json'), 'utf8'));
  for (const relPath of [
    'repo/scripts/toolkit-codex-session-start.cjs',
    'repo/scripts/toolkit-codex-session-start.ps1',
  ]) {
    const target = path.join(repoPath, ...relPath.split('/'));
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.copyFileSync(path.join(repoRoot, ...relPath.split('/')), target);
  }
  completeCoreCacheFixture(repoPath);
  writeFile(path.join(repoPath, 'repo', 'scripts', 'setup-toolkit.cjs'), [
    '#!/usr/bin/env node',
    "'use strict';",
    ''
  ].join('\n'));
  writeFile(path.join(repoPath, 'repo', 'scripts', 'setup-codex-toolkit-plugin.cjs'), [
    '#!/usr/bin/env node',
    "'use strict';",
    "const fs = require('node:fs');",
    "const path = require('node:path');",
    "const source = process.cwd();",
    "const oldRoot = process.env.PLUGIN_ROOT;",
    "if (!oldRoot) { console.error('missing PLUGIN_ROOT'); process.exit(9); }",
    "const target = process.env.TOOLKIT_TEST_CODEX_NEW_CACHE || oldRoot;",
    "fs.rmSync(oldRoot, { recursive: true, force: true });",
    "fs.rmSync(target, { recursive: true, force: true });",
    "fs.mkdirSync(path.dirname(target), { recursive: true });",
    "fs.cpSync(source, target, {",
    "  recursive: true,",
    "  filter: (src) => !src.split(path.sep).includes('.git')",
    "});",
    "if (process.platform === 'win32') {",
    "  const hooksPath = path.join(target, '.codex-plugin', 'hooks', 'hooks.json');",
    "  const hooks = JSON.parse(fs.readFileSync(hooksPath, 'utf8'));",
    `  hooks.hooks.SessionStart[0].hooks[0].commandWindows = ${JSON.stringify(windowsSessionStartCommand())};`,
    "  for (const group of [...hooks.hooks.PreToolUse, ...hooks.hooks.UserPromptSubmit]) {",
    `    for (const hook of group.hooks) if (hook.command === ${JSON.stringify(sourceHelperHookCommand())}) hook.commandWindows = ${JSON.stringify(windowsHelperHookCommand())};`,
    "  }",
    `  hooks.hooks.Stop[0].hooks[0].commandWindows = ${JSON.stringify(windowsCheckpointHookCommand())};`,
    `  hooks.hooks.PostToolUse[0].hooks[0].commandWindows = ${JSON.stringify(windowsCheckpointHookCommand())};`,
    "  fs.writeFileSync(hooksPath, JSON.stringify(hooks, null, 2) + '\\n');",
    "  const runtimePath = path.join(target, '.codex-plugin', 'session-start-runtime.json');",
    "  fs.writeFileSync(runtimePath, JSON.stringify({ schema: 1, node_path: process.execPath }, null, 2) + '\\n');",
    "}",
    "process.stdout.write(JSON.stringify({ ok: true, version: '9.9.9', cache_root: target }, null, 2));",
    ''
  ].join('\n'));
}

test('Codex SessionStart hook adds no rules notice for a repository with only its own AGENTS.md', () => {
  const root = tmpRoot();
  fs.mkdirSync(path.join(root, '.git'), { recursive: true });
  writeFile(path.join(root, 'AGENTS.md'), '# Project rules\n\nOur own.\n');
  const hub = path.join(root, '.test-home', 'hub', 'current');
  writeDisabledHookHub(hub);

  // Repository updates have their own tests; this session start skips them (the flag the delegated
  // sync uses), so it runs only the maintenance under test and never touches the recorded checkout.
  const result = run(['--hub', hub, '--hook', '--sync-enabled', '--write', '--skip-repo-auto-update', '--sync-source', 'codex-plugin'], {
    cwd: root,
    env: isolatedHomeEnv(path.join(root, '.test-home'), {
      PATH: process.env.PATH,
      PLUGIN_ROOT: repoRoot
    })
  });

  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout, 'Toolkit local bridge: auto-sync disabled; run node repo/scripts/toolkit-local-bridge.cjs --audit for status.\n');
  assert.doesNotMatch(`${result.stdout}\n${result.stderr}`, /STOP: Root AGENTS\.md is missing|repo-local repository-agent-rules are not installed/);
});

test('hook report tells user to run setup toolkit when Codex native plugin cache is stale', () => {
  const root = tmpRoot();
  const sourceRepo = createMinimalToolkitSource(root, { alpha: 'alpha codex cache source\n' });
  const stalePluginRoot = path.join(root, 'codex-cache', 'ai-agent-toolkit');
  const hub = path.join(root, 'hub', 'current');

  writeFile(path.join(stalePluginRoot, 'skills', 'alpha', 'SKILL.md'), 'old alpha cache\n');
  let result = run([
    '--hub', hub,
    '--repo-path', sourceRepo,
    '--write',
    '--enable-auto-sync',
    '--enable-auto-sync',
    '--sync-source', 'codex-plugin'
  ], { env: isolatedHomeEnv(root, { PATH: process.env.PATH }) });
  assert.equal(result.status, 0, result.stderr);

  result = run(['--hub', hub, '--hook', '--sync-enabled', '--write', '--sync-source', 'codex-plugin'], {
    env: isolatedHomeEnv(root, {
      PATH: process.env.PATH,
      PLUGIN_ROOT: stalePluginRoot
    })
  });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /^Toolkit: action needed \(this session start\): .+ Tell the owner before other work\.$/m);

  const report = readLatestReport(hub);
  assert.match(report.text, /Codex native plugin cache: `stale`/);
  assert.match(report.text, /Action needed: enable Codex plugin auto-refresh in setup, or run `setup toolkit`\./);
  assert.match(report.text, /Enable Codex plugin auto-refresh|run `setup toolkit`/);
  assert.match(report.state.last_update_report_signature, /^[a-f0-9]{64}$/);

  result = run(['--hub', hub, '--hook', '--sync-enabled', '--write', '--sync-source', 'codex-plugin'], {
    env: isolatedHomeEnv(root, {
      PATH: process.env.PATH,
      PLUGIN_ROOT: stalePluginRoot
    })
  });
  assert.equal(result.status, 0, result.stderr);
  // The same action-required result writes no new report, but the session still hears about it.
  assert.doesNotMatch(result.stdout, /Toolkit local bridge sync complete\./);
  assert.match(result.stdout, /^Toolkit: action needed \(2 session starts in a row since \d{4}-\d{2}-\d{2}\): Toolkit did not update, because its own folder is missing or not set up the way it expects\. There is more than one problem; the details list them all\. Update report: toolkit-update-[\d-]+\.md in the Toolkit update-report folder\. Tell the owner before other work\.$/m);
  const repeatedState = readJson(path.join(hub, 'state.json'));
  assert.equal(repeatedState.last_update_report_path, report.reportPath);
  assert.equal(repeatedState.last_update_report_signature, report.state.last_update_report_signature);
});

// A home where Codex shows the plugin: an old copy in its folder and turned on in the config. `start` runs one session
// start; TEST_HELPER_LIMIT gives the setup helper a limit of a few milliseconds, and TEST_HELPER_CUT stands in for a
// helper stopped at its limit after it had done that change (a script), or for one that ended as the script returns, both through a module loaded before the bridge.
const PLUGIN_ON = '[plugins."ai-agent-toolkit@ai-agent-toolkit-local"]\nenabled = true\n';
function createHelperLimitFixture() {
  const fixture = createRepoAutoUpdateFixture();
  const root = fixture.root;
  const stalePluginRoot = path.join(root, 'codex-cache', 'ai-agent-toolkit');
  const codexHome = path.join(root, '.codex');
  const hub = path.join(root, 'hub', 'current');
  const preload = path.join(root, 'short-helper-limit.cjs');
  writeFile(preload, [
    "'use strict';",
    "const children = require('node:child_process');",
    'const { spawnSync } = children;',
    'children.spawnSync = (program, args, options) => {',
    "  const helper = Array.isArray(args) && args.some((arg) => /setup-codex-toolkit-plugin\\.cjs$/.test(arg));",
    '  if (helper && process.env.TEST_HELPER_CUT) {',
    "    const ended = new Function('require', process.env.TEST_HELPER_CUT)(require);",
    "    if (ended) [ended.stdout, ended.stderr].forEach((text, at) => { if (text) require('node:fs').writeSync(options.stdio[at + 1], text); });",
    "    return ended || { status: null, stdout: '', stderr: '', error: Object.assign(new Error('spawnSync node ETIMEDOUT'), { code: 'ETIMEDOUT' }) };",
    '  }',
    '  return spawnSync(program, args, helper && process.env.TEST_HELPER_LIMIT ? { ...options, timeout: Number(process.env.TEST_HELPER_LIMIT) } : options);',
    '};',
    ''
  ].join('\n'));
  writeCodexPluginRefreshFixture(fixture.repo);
  commitAll(fixture.repo, 'codex plugin refresh fixture');
  git(fixture.repo, ['push', 'origin', 'main']);
  const showPlugin = () => {
    writeFile(path.join(stalePluginRoot, 'skills', 'alpha', 'SKILL.md'), 'old alpha cache\n');
    writeFile(path.join(stalePluginRoot, '.codex-plugin', 'plugin.json'), '{"name":"ai-agent-toolkit","version":"1.0.0"}\n');
    writeFile(path.join(codexHome, 'config.toml'), PLUGIN_ON);
  };
  showPlugin();
  const setup = run(['--hub', hub, '--repo-path', fixture.repo, '--repo-remote', fixture.origin, '--write', '--enable-auto-sync', '--enable-codex-plugin-auto-refresh',
    '--sync-source', 'codex-plugin'], { env: isolatedHomeEnv(root, { PATH: process.env.PATH, CODEX_HOME: codexHome }) });
  assert.equal(setup.status, 0, setup.stderr);
  const start = (extra = {}) => spawnSync(process.execPath, ['--require', preload, script, '--hub', hub, '--hook', '--sync-enabled', '--write', '--sync-source', 'codex-plugin'], {
    cwd: repoRoot, encoding: 'utf8', timeout: 300000,
    env: { ...process.env, TEST_HELPER_LIMIT: '', TEST_HELPER_CUT: '', ...isolatedHomeEnv(root, { PATH: process.env.PATH, PLUGIN_ROOT: stalePluginRoot, CODEX_HOME: codexHome }), ...extra }
  });
  return { hub, codexHome, stalePluginRoot, showPlugin, start };
}

// PR 2216 G2 L3 (#1005): a Codex setup helper stopped at its limit was told as a failed refresh, with a window and
// `setup toolkit`. The real bridge and a real helper stopped by a limit of a few milliseconds, set by a module loaded
// before the bridge. Red before: the copy was recorded as refresh-failed.
test('a Codex setup helper that runs out of time is told as out of time, and the next start runs it again', () => {
  const { hub, start } = createHelperLimitFixture();

  const late = start({ TEST_HELPER_LIMIT: '5' });
  assert.equal(late.status, 0, late.stderr);
  assert.match(late.stdout, /^Toolkit: no action needed yet \(this session start\): Toolkit ran out of time while it updated its copy in Codex/m);
  assert.doesNotMatch(late.stdout, /Tell the owner|setup toolkit/);
  const report = readLatestReport(hub);
  assert.match(report.text, /^What to do: Nothing now\. Toolkit tries again at the next start\.$/m);
  assert.match(report.text, /Codex native plugin cache: `refresh-out-of-time`/);
  assert.match(report.text, /The plugin setup helper ran out of time after 180 seconds \(ETIMEDOUT\)/);
  assert.doesNotMatch(report.text, /run `setup toolkit`|paste this line/);

  const retry = start();
  assert.equal(retry.status, 0, retry.stderr);
  assert.doesNotMatch(retry.stdout, /action needed/);
  assert.match(readLatestReport(hub).text, /Codex native plugin cache: `refreshed`/);
  assert.equal(readJson(path.join(hub, 'state.json')).open_action_report, null);
});

// The line that the helper prints for setup alone is not for the person who reads the report.
test('a Codex setup helper that refuses is reported in its own words, without the line it prints for setup', () => {
  const { hub, start } = createHelperLimitFixture();
  const line = `${new CodexSetupRefusal('binding-changed', { seen: 'config-saved' }).line}\n`;
  for (const [input, ended, wanted] of [
    ['words and the line', { status: 1, stdout: line, stderr: 'FAIL: the marketplace is bound elsewhere\n' }, /auto-refresh failed: FAIL: the marketplace is bound elsewhere`$/m],
    ['words of two lines', { status: 1, stdout: line, stderr: 'FAIL: first\n  Next: second\n' }, /auto-refresh failed: FAIL: first\s+Next: second/],
    ['no words on the error output', { status: 1, stdout: 'only here\n', stderr: '' }, /auto-refresh failed: only here`$/m],
    ['a helper that did not start', { status: null, stdout: '', stderr: '', error: { message: 'spawn failed', code: 'EACCES' } }, /auto-refresh failed: \S/],
  ]) {
    assert.equal(start({ TEST_HELPER_CUT: `return ${JSON.stringify(ended)};` }).status, 0, input);
    const { text } = readLatestReport(hub);
    assert.match(text, /Codex native plugin cache: `refresh-failed`/, input);
    assert.match(text, wanted, input);
    assert.doesNotMatch(text, /reason_code/, input);
  }
});

// A helper stopped at its limit may have taken the plugin away, and then no next start runs in Codex to try again. So
// "nothing now" needs the folder, the config and the setup record to agree. Before: each of these said "nothing now".
test('a Codex setup helper stopped part-way asks for setup unless every sign says the plugin is still there', () => {
  const { hub, codexHome, stalePluginRoot, showPlugin, start } = createHelperLimitFixture();
  const config = path.join(codexHome, 'config.toml');
  const record = path.join(codexHome, 'ai-agent-toolkit-setup-journal.json');
  const open = JSON.stringify({ schema: 1, status: 'in-progress', step: 'plugin-replacement' });
  const files = "const fs = require('node:fs');";
  const remove = (target) => `${files} fs.rmSync(${JSON.stringify(target)}, { recursive: true, force: true });`;
  const write = (target, text) => `${files} fs.writeFileSync(${JSON.stringify(target)}, ${JSON.stringify(text)});`;
  for (const [input, cut, doubt] of [
    ['the plugin folder is gone', remove(stalePluginRoot), /its folder is gone or not complete/],
    ['the folder is there and the config no longer lists the plugin', write(config, 'model = "x"\n'), /the Codex config does not show it as on/],
    ['both are there and the plugin is turned off', write(config, PLUGIN_ON.replace('true', 'false')), /the Codex config does not show it as on/],
    ['both are there and the removal is still open in the record', write(record, open), /a setup step of it is still open/],
    ['the config cannot be read', remove(config), /the Codex config does not show it as on/],
    ['the record cannot be read', write(record, '{'), /a setup step of it is still open/]
  ]) {
    showPlugin();
    fs.rmSync(record, { force: true });
    const late = start({ TEST_HELPER_CUT: cut });
    assert.equal(late.status, 0, late.stderr);
    assert.match(late.stdout, /^Toolkit: action needed .*could not update its copy in Codex.*Tell the owner before other work\.$/m, input);
    assert.doesNotMatch(late.stdout, /no action needed/, input);
    const { text } = readLatestReport(hub);
    assert.match(text, /Codex native plugin cache: `refresh-failed`/, input);
    assert.match(text, doubt, input);
    assert.match(text, /setup-codex-toolkit-plugin\.cjs" --write/, 'and names the command for a Codex without Toolkit');
    assert.doesNotMatch(text, /Nothing now/, input);
  }
  showPlugin();
  fs.rmSync(record, { force: true });
  const healed = start();
  assert.doesNotMatch(healed.stdout, /action needed/, healed.stdout);
});

test('hook report does not ask to enable Codex auto-refresh when it is already enabled', () => {
  const fixture = createRepoAutoUpdateFixture();
  const root = fixture.root;
  const sourceRepo = fixture.repo;
  const stalePluginRoot = path.join(root, 'codex-cache', 'ai-agent-toolkit');
  const hub = path.join(root, 'hub', 'current');

  writeCodexPluginRefreshFixture(sourceRepo);
  // The checkout is clean and current with its origin, as a real managed checkout is.
  commitAll(sourceRepo, 'codex plugin refresh fixture');
  git(sourceRepo, ['push', 'origin', 'main']);
  writeFile(path.join(stalePluginRoot, 'skills', 'alpha', 'SKILL.md'), 'old alpha cache\n');
  let result = run([
    '--hub', hub,
    '--repo-path', sourceRepo,
    '--repo-remote', fixture.origin,
    '--write',
    '--enable-auto-sync',
    '--enable-codex-plugin-auto-refresh',
    '--enable-auto-sync',
    '--sync-source', 'codex-plugin'
  ], { env: isolatedHomeEnv(root, { PATH: process.env.PATH }) });
  assert.equal(result.status, 0, result.stderr);

  result = run(['--hub', hub, '--hook', '--sync-enabled', '--write', '--sync-source', 'codex-plugin'], {
    env: isolatedHomeEnv(root, {
      PATH: process.env.PATH,
      PLUGIN_ROOT: stalePluginRoot
    })
  });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Toolkit local bridge sync complete\./);

  const report = readLatestReport(hub);
  assert.match(report.text, /Action needed: none\./);
  assert.match(report.text, /Codex plugin updated to 9\.9\.9\. It takes effect in your next Codex session\./);
  assert.match(report.text, /Codex native plugin cache: `refreshed`/);
  assert.doesNotMatch(report.text, /Enable Codex plugin auto-refresh/);
  assert.doesNotMatch(report.text, /run `setup toolkit`/);
});

test('Codex auto-refresh across a version bump checks the newly installed cache folder', () => {
  const fixture = createRepoAutoUpdateFixture();
  const root = fixture.root;
  const oldPluginRoot = path.join(root, 'codex-cache', 'ai-agent-toolkit', '3.6.0');
  const newPluginRoot = path.join(root, 'codex-cache', 'ai-agent-toolkit', '3.7.0');
  const hub = path.join(root, 'hub', 'current');

  writeCodexPluginRefreshFixture(fixture.repo);
  // The checkout is clean and current with its origin, as a real managed checkout is.
  commitAll(fixture.repo, 'codex plugin refresh fixture');
  git(fixture.repo, ['push', 'origin', 'main']);
  writeFile(path.join(oldPluginRoot, 'skills', 'alpha', 'SKILL.md'), 'old alpha cache\n');
  let result = run([
    '--hub', hub, '--repo-path', fixture.repo, '--repo-remote', fixture.origin, '--write', '--enable-auto-sync',
    '--enable-codex-plugin-auto-refresh', '--sync-source', 'codex-plugin'
  ], { env: isolatedHomeEnv(root, { PATH: process.env.PATH }) });
  assert.equal(result.status, 0, result.stderr);

  result = run(['--hub', hub, '--hook', '--sync-enabled', '--write', '--sync-source', 'codex-plugin'], {
    env: isolatedHomeEnv(root, { PATH: process.env.PATH, PLUGIN_ROOT: oldPluginRoot, TOOLKIT_TEST_CODEX_NEW_CACHE: newPluginRoot })
  });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(fs.existsSync(oldPluginRoot), false, 'the folder the hook ran from was replaced');
  assert.equal(fs.existsSync(path.join(newPluginRoot, '.codex-plugin', 'plugin.json')), true);
  const report = readLatestReport(hub);
  assert.match(report.text, /Codex native plugin cache: `refreshed`/);
  assert.match(report.text, /Codex plugin updated to 9\.9\.9\. It takes effect in your next Codex session\./);
  assert.doesNotMatch(report.text, /refresh-failed|run `setup toolkit`/);
});

test('hook auto-refreshes stale Codex native plugin cache only after setup opt-in', () => {
  const fixture = createRepoAutoUpdateFixture();
  const hub = path.join(fixture.root, 'hub', 'current');
  const stalePluginRoot = path.join(fixture.root, 'codex-cache', 'ai-agent-toolkit');
  writeCodexPluginRefreshFixture(fixture.repo);
  const refreshedCommit = commitAll(fixture.repo, 'add codex plugin refresh fixture');
  git(fixture.repo, ['push', 'origin', 'main']);
  writeFile(path.join(stalePluginRoot, 'repo', 'scripts', 'toolkit-local-bridge.cjs'), '// stale bridge cache\n');

  let result = run([
    '--hub', hub,
    '--repo-path', fixture.repo,
    '--repo-branch', 'main',
    '--repo-remote', fixture.origin,
    '--enable-auto-sync',
    '--enable-codex-plugin-auto-refresh',
    '--write'
  ], { env: isolatedHomeEnv(fixture.root, { PATH: process.env.PATH }) });
  assert.equal(result.status, 0, result.stderr);

  result = run(['--hub', hub, '--hook', '--sync-enabled', '--write', '--sync-source', 'codex-plugin'], {
    env: isolatedHomeEnv(fixture.root, {
      PATH: process.env.PATH,
      PLUGIN_ROOT: stalePluginRoot
    })
  });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Toolkit local bridge sync complete\./);
  assert.equal(currentCommit(fixture.repo), refreshedCommit);
  assert.deepEqual(
    verifyInstalledCacheFreshness(stalePluginRoot, fixture.repo),
    [],
    'auto-refresh should leave the installed plugin cache matching the trusted repo'
  );

  const report = readLatestReport(hub);
  assert.match(report.text, /Codex plugin updated to 9\.9\.9\. It takes effect in your next Codex session\./);
  assert.match(report.text, /Codex native plugin cache: `refreshed`/);
  const state = readJson(path.join(hub, 'state.json'));
  assert.equal(state.codex_plugin_auto_refresh_enabled, true);
});

// The session start prints only the problem line, so the report is where the error itself and what helps with it are.
test('a report holds the error in its own words and what helps with a refused sign-in', () => {
  for (const [refused, holds] of [
    ['fetch', ['Git said: `could not read Username', 'Credential hint: fetch failed in this environment. ', 'gh auth login']],
    ['remote', ['in full: `origin remote does not match configured Toolkit repo remote: ']],
  ]) {
    const fixture = createRepoAutoUpdateFixture();
    const hub = path.join(fixture.root, 'hub', 'current');
    const env = isolatedHomeEnv(fixture.root, { PATH: process.env.PATH });
    const setup = run(['--hub', hub, '--repo-path', fixture.repo, '--repo-remote', fixture.origin, '--enable-auto-sync', '--write'], { env });
    assert.equal(setup.status, 0, setup.stderr);
    if (refused === 'remote') git(fixture.repo, ['remote', 'set-url', 'origin', 'https://github.com/example-owner/other.git']);
    // A git remote helper of the fixture's own stands in for a server that refuses the sign-in.
    else git(fixture.repo, ['config', 'remote.origin.uploadpack', 'echo could not read Username >&2; false']);
    const start = run(['--hub', hub, '--hook', '--sync-enabled', '--write', '--sync-source', 'codex-plugin'], { env });
    assert.equal(start.stdout.trim().split('\n').length, 1, start.stdout);
    const { text } = readLatestReport(hub);
    for (const words of holds) assert.ok(text.includes(words), `${refused}: ${words}\n${text}`);
  }
});

test('Codex auto-refresh runs before a delegated hub sync failure', () => {
  const fixture = createRepoAutoUpdateFixture();
  const hub = path.join(fixture.root, 'hub', 'current');
  const stalePluginRoot = path.join(fixture.root, 'codex-cache', 'ai-agent-toolkit');
  writeFile(path.join(stalePluginRoot, 'repo', 'scripts', 'toolkit-local-bridge.cjs'), '// stale bridge cache\n');

  let result = run([
    '--hub', hub,
    '--repo-path', fixture.repo,
    '--repo-branch', 'main',
    '--repo-remote', fixture.origin,
    '--enable-auto-sync',
    '--enable-codex-plugin-auto-refresh',
    '--write'
  ], { env: isolatedHomeEnv(fixture.root, { PATH: process.env.PATH }) });
  assert.equal(result.status, 0, result.stderr);

  writeCodexPluginRefreshFixture(fixture.upstream);
  writeFile(path.join(fixture.upstream, 'repo', 'scripts', 'toolkit-local-bridge.cjs'), [
    '#!/usr/bin/env node',
    "'use strict';",
    "console.error('Refusing downgrade: delegated fixture is intentionally older than hub state');",
    'process.exit(42);',
    ''
  ].join('\n'));
  git(fixture.upstream, ['add', '.']);
  git(fixture.upstream, ['commit', '-m', 'refresh codex cache but fail delegated sync']);
  git(fixture.upstream, ['push', 'origin', 'main']);

  result = run(['--hub', hub, '--hook', '--sync-enabled', '--write', '--sync-source', 'codex-plugin'], {
    env: isolatedHomeEnv(fixture.root, {
      PATH: process.env.PATH,
      PLUGIN_ROOT: stalePluginRoot
    })
  });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /^Toolkit: action needed \(this session start\): .+ Tell the owner before other work\.$/m);
  assert.equal(result.stdout.trim().split('\n').length, 1, 'the error itself is in the report, not in a second line');
  assert.deepEqual(
    verifyInstalledCacheFreshness(stalePluginRoot, fixture.repo),
    [],
    'auto-refresh should still update the Codex plugin cache before delegated sync failure is reported'
  );

  const report = readLatestReport(hub);
  assert.match(report.text, /Codex plugin updated to 9\.9\.9\. It takes effect in your next Codex session\./);
  assert.match(report.text, /Codex native plugin cache: `refreshed`/);
  assert.match(report.text, /repo update status: `sync-delegation-failed`/);
  assert.match(report.text, /warning\/error: `delegated repo sync failed:/);
});

// The Codex session start keeps Toolkit's copies in Antigravity current from the managed checkout (never
// the copy Codex runs), once the owner chose them; with no copies chosen it writes nothing there.
test('Codex session start refreshes Toolkit\'s Antigravity copies from the managed checkout only when chosen', () => {
  const { AntigravityGlobalSkills } = require('../scripts/toolkit-antigravity-project-skills.cjs');
  const root = tmpRoot();
  const sourceRepo = createMinimalToolkitSource(root, { alpha: 'alpha v1\n' });
  writeFile(path.join(sourceRepo, 'repo', 'contracts', 'toolkit-local-bridge', 'version.json'), '{"version":"1.0.0"}\n');
  writeFile(path.join(sourceRepo, 'repo', 'contracts', 'third-party', 'n8n-io-skills', 'skills', 'n8n-one-official', 'SKILL.md'), 'n8n v1\n');
  commitAll(sourceRepo, 'checkout files');
  const hub = path.join(root, 'hub', 'current');
  const env = isolatedHomeEnv(root, { PATH: process.env.PATH });
  let result = run(['--hub', hub, '--repo-path', sourceRepo, '--write', '--enable-auto-sync', '--sync-source', 'codex-plugin'], { env });
  assert.equal(result.status, 0, result.stderr);
  // Repository updates have their own tests; this session start skips them (the flag the delegated
  // sync uses), so it runs only the maintenance under test and never touches the recorded checkout.
  const hook = () => run(['--hub', hub, '--hook', '--sync-enabled', '--write', '--skip-repo-auto-update', '--sync-source', 'codex-plugin'], { env });
  const gemini = path.join(root, '.gemini');

  // Not chosen: nothing is created under Antigravity's folder.
  result = hook();
  assert.equal(result.status, 0, result.stderr);
  assert.equal(fs.existsSync(gemini), false);

  // Chosen in setup, then the managed checkout moves on.
  fs.mkdirSync(gemini);
  new AntigravityGlobalSkills({ toolkitRoot: sourceRepo, homeDir: root }).install();
  writeFile(path.join(sourceRepo, 'skills', 'alpha', 'SKILL.md'), 'alpha v2\n');
  commitAll(sourceRepo, 'alpha v2');
  result = hook();
  assert.equal(result.status, 0, result.stderr);
  const target = path.join(gemini, 'config', 'skills');
  assert.equal(fs.readFileSync(path.join(target, 'alpha', 'SKILL.md'), 'utf8'), 'alpha v2\n', 'copied from the managed checkout');
  assert.equal(fs.readFileSync(path.join(target, 'n8n-one-official', 'SKILL.md'), 'utf8'), 'n8n v1\n');
  assert.deepEqual(fs.readdirSync(target).sort(), ['alpha', 'n8n-one-official'], 'nothing from the copy Codex runs');
  const report = readLatestReport(hub);
  assert.match(report.text, /- Antigravity skills: refreshed 2 of Toolkit's copies\./);
});

test('Toolkit exposes a local Codex marketplace wrapper for supported plugin install', () => {
  const marketplace = readJson(path.join(repoRoot, '.agents', 'plugins', 'marketplace.json'));
  assert.equal(marketplace.name, 'ai-agent-toolkit-local');
  assert.equal(marketplace.interface.displayName, 'AI Agent Toolkit local');
  assert.equal(Array.isArray(marketplace.plugins), true);
  assert.equal(marketplace.plugins.length, 1);
  assert.deepEqual(marketplace.plugins[0], {
    name: 'ai-agent-toolkit',
    source: {
      source: 'local',
      path: '.'
    },
    policy: {
      installation: 'AVAILABLE',
      authentication: 'ON_USE'
    },
    category: 'Developer Tools'
  });
});
