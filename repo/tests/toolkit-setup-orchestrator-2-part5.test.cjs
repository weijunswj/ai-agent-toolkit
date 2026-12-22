'use strict';
const test = require('node:test');
const {
  assert, fs, path, spawnSync, repoRoot, script, tmpRoot, isolatedHomeEnv, writeFile, run, runTestGit, escapeRegExp,
  createGitBackedSetupRepo, createGitBackedRealSetupRepo, createFakeManagedSetupScript,
  runWithUnclosedStdin, codexConfig, backupFiles
} = require('./toolkit-setup-test-support.cjs');
const delegation = require('../scripts/codex-delegation-config.cjs');

// Split by complete test declarations to keep the per-file time budget.
// Removal guard for task 1047 (old setup flags and answers removed); delete it in that task's last pull request.
test('the removed setup flags and helper answers are refused before any write', () => {
  const root = tmpRoot();
  const { origin, setupRepo } = createGitBackedSetupRepo(root);
  const configPath = codexConfig(root);
  const original = Buffer.from(`[agents]\n${delegation.expectedLegacyBlock(1)}\n`);
  const editorLog = path.join(root, 'editor.log');
  writeFile(configPath, original.toString('utf8'));
  for (const [extra, refusal] of [
    [['--codex-helper-capacity', 'migrate'], /Unsupported --codex-helper-capacity choice: migrate\. Use one of: keep, one-helper, root-only, custom, remove/],
    [['--codex-helper-capacity', 'skip'], /Unsupported --codex-helper-capacity choice: skip\. Use one of: keep, one-helper, root-only, custom, remove/],
    [['--codex-helper-capacity=ram-safe'], /Unsupported --codex-helper-capacity choice: ram-safe\. Use one of: keep, one-helper, root-only, custom, remove/],
    [['--codex-helper-capacity', 'advanced'], /Unsupported --codex-helper-capacity choice: advanced\. Use one of: keep, one-helper, root-only, custom, remove/],
    [['--codex-delegation-control', 'limit'], /Unknown argument: --codex-delegation-control\. Run setup with --help for the options to use instead/],
    [['--enable-update-report-open'], /Unknown argument: --enable-update-report-open\. Run setup with --help for the options to use instead/],
    [['--disable-update-report-open'], /Unknown argument: --disable-update-report-open\. Run setup with --help for the options to use instead/],
    [['--skip-update-report-open'], /Unknown argument: --skip-update-report-open\. Run setup with --help for the options to use instead/],
    [['--keep-update-report-open'], /Unknown argument: --keep-update-report-open\. Run setup with --help for the options to use instead/],
  ]) {
    const result = run([
      '--execute', '--repo-root', setupRepo, '--repo-remote', origin,
      '--yes-recommended', '--skip-codex-plugin-auto-refresh', ...extra,
    ], { env: { ...isolatedHomeEnv(root), SETUP_FAKE_CODEX_EDITOR_LOG: editorLog } });
    assert.notEqual(result.status, 0, extra.join(' '));
    assert.match(result.stderr, refusal, extra.join(' '));
  }
  assert.deepEqual(fs.readFileSync(configPath), original);
  assert.equal(fs.existsSync(editorLog), false);
  assert.equal(fs.existsSync(path.join(setupRepo, 'PLUGIN_SETUP.log')), false);
  assert.equal(fs.existsSync(path.join(setupRepo, 'BRIDGE_ARGS.log')), false);
  assert.deepEqual(backupFiles(root), []);
});

test('unsupported V2 child tables stop before confirmation or any setup mutation', () => {
  const root = tmpRoot();
  const { origin, setupRepo } = createGitBackedSetupRepo(root);
  const configPath = codexConfig(root);
  const editorLog = path.join(root, 'editor.log');
  const original = Buffer.from('[features.multi_agent_v2]\nenabled = true\n\n[features.multi_agent_v2.custom]\nvalue = "unsupported"\n');
  writeFile(configPath, original.toString('utf8'));
  const result = run([
    '--execute', '--repo-root', setupRepo, '--repo-remote', origin,
    '--yes-recommended', '--skip-codex-plugin-auto-refresh',
  ], { env: { ...isolatedHomeEnv(root), SETUP_FAKE_CODEX_EDITOR_LOG: editorLog } });
  assert.equal(result.status, 23, result.stderr || result.stdout);
  assert.match(result.stderr, /unsupported child tables/);
  assert.doesNotMatch(result.stdout, /Type apply to approve/);
  assert.doesNotMatch(result.stderr, /answer `apply`/);
  assert.deepEqual(fs.readFileSync(configPath), original);
  assert.equal(fs.existsSync(editorLog), false);
  assert.equal(fs.existsSync(path.join(setupRepo, 'PLUGIN_SETUP.log')), false);
  assert.equal(fs.existsSync(path.join(setupRepo, 'BRIDGE_ARGS.log')), false);
  assert.deepEqual(backupFiles(root), []);
});
