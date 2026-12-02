'use strict';
const test = require('node:test');
const core = require('../scripts/setup-toolkit-core.cjs');
const {
  assert, fs, path, script, tmpRoot, isolatedHomeEnv, writeFile, run, runTestGit,
  createFakeManagedSetupScript, createGitBackedRealSetupRepo, runWithUnclosedStdin, codexConfig,
} = require('./toolkit-setup-test-support.cjs');
function markerCount(text, marker) {
  return String(text || '').split(marker).length - 1;
}
function snapshotOwned(root) {
  if (!fs.existsSync(root)) return [];
  return fs.readdirSync(root, { recursive: true })
    .map((entry) => path.join(root, entry))
    .filter((entry) => fs.lstatSync(entry).isFile())
    .sort()
    .map((entry) => [path.relative(root, entry).replaceAll('\\', '/'), fs.readFileSync(entry).toString('hex')]);
}
function seedOwnedMutationSentinels(root) {
  const paths = [
    '.ai-agent-toolkit/current/manifest.json',
    '.ai-agent-toolkit/current/state.json',
    '.ai-agent-toolkit/current/.toolkit-staging-owner.json',
    '.ai-agent-toolkit/staging/managed/sentinel.json',
    '.ai-agent-toolkit/update-reports/sentinel.txt',
    '.codex/config.toml',
    '.codex/plugins/cache/ai-agent-toolkit-local/ai-agent-toolkit/stale/manifest.json',
    '.config/opencode/skills/ai-agent-toolkit/sentinel.txt',
    '.ag2/plugins/ai-agent-toolkit/sentinel.txt',
    '.claude/plugins/cache/ai-agent-toolkit-local/ai-agent-toolkit/stale/plugin.json',
  ];
  for (const rel of paths) writeFile(path.join(root, ...rel.split('/')), `sentinel:${rel}\n`);
}
function createSequencedProtocolFake(root, options = {}) {
  const fake = createFakeManagedSetupScript(root);
  const bank = Buffer.from(options.bank || [
    `${core.QUESTION_BANK_BEGIN}\r\n`,
    '# Toolkit setup choices\r\n',
    `${core.QUESTION_BANK_COMPLETE}\r\n`,
  ].join(''), 'utf8');
  const receipt = {
    protocol: core.MANAGED_QUESTION_BANK_PROTOCOL,
    event: 'question-bank-complete',
    stream: 'stdout',
    begin_markers: 1,
    complete_markers: 1,
    question_count: 1,
    bank_byte_length: options.bankByteLength ?? bank.length,
    bank_sha256: options.bankSha256 || require('node:crypto').createHash('sha256').update(bank).digest('hex'),
  };
  const chunks = options.chunks || [bank.subarray(0, 17), bank.subarray(17, bank.length - 9), bank.subarray(bank.length - 9)];
  const control = options.control || `${JSON.stringify(receipt)}\n`;
  writeFile(fake.scriptPath, [
    '#!/usr/bin/env node', "'use strict';", "const fs = require('node:fs');",
    `const protocol = ${JSON.stringify(core.MANAGED_QUESTION_BANK_PROTOCOL)};`,
    "if (process.argv.length === 3 && process.argv[2] === '--managed-question-bank-protocol-probe') {",
    "  process.stdout.write(JSON.stringify({ protocol, question_bank_stream: 'stdout', control_fd: 3, acknowledgement_fd: 4, pause_status: 23 }) + '\\n');",
    '  process.exit(0);',
    '}',
    '(async () => {',
    ...(options.receiptFirst === false ? [] : [`  fs.writeSync(3, ${JSON.stringify(control)});`]),
    ...chunks.map((chunk, index) => `  ${index ? `await new Promise((resolve) => setTimeout(resolve, ${options.delayMs || 40})); ` : ''}fs.writeSync(1, Buffer.from(${JSON.stringify(Buffer.from(chunk).toString('base64'))}, 'base64'));`),
    ...(options.receiptFirst === false ? [`  fs.writeSync(3, ${JSON.stringify(control)});`] : []),
    ...(options.awaitAcknowledgement === false ? [] : [
      "  const acknowledgement = fs.readFileSync(4, 'utf8').trim();",
      ...(options.ackLogPath ? [`  fs.writeFileSync(${JSON.stringify(options.ackLogPath)}, acknowledgement);`] : []),
      "  if (acknowledgement !== 'question-bank-visible') process.exit(91);",
    ]),
    `  process.exit(${options.exitCode ?? 23});`,
    '})().catch(() => process.exit(92));',
    '',
  ].join('\n'));
  return { ...fake, bank };
}
function runFake(options = {}, argv = ['--execute', '--profile', 'auto-main', '--host', 'claude-code']) {
  const root = tmpRoot();
  const fake = createFakeManagedSetupScript(root, options);
  const result = run(argv, { env: isolatedHomeEnv(root), timeout: 30000 });
  return { root, fake, result };
}
function realManagedFixture() {
  const root = tmpRoot();
  const { origin } = createGitBackedRealSetupRepo(root);
  const managedPath = path.join(root, '.ai-agent-toolkit', 'source', 'ai-agent-toolkit');
  runTestGit(root, ['clone', '--branch', 'main', origin, managedPath]);
  return { root, origin, managedPath };
}
function assertCompletedWithoutClaudePlugin(status, result) {
  assert.equal(status, core.SETUP_ACTION_REQUIRED, result.stderr || result.stdout);
  assert.match(result.stdout, /## Install check\nInstall check: action required\nClaude Code plugin: Toolkit \S+ is not installed, enabled and current in Claude Code, so its hooks are not enforced\./);
  assert.doesNotMatch(result.stderr, /Managed setup failed/);
}
function runRealManaged(fixture, extraArgs = [], input, options = {}) {
  return run([
    '--execute', '--profile', 'auto-main', '--host', 'claude-code',
    '--repo-remote', fixture.origin, ...extraArgs,
  ], { env: { ...(options.baseEnv || isolatedHomeEnv(fixture.root)), ...(options.env || {}) }, input, timeout: 300000 });
}

// Split by complete test declarations to keep the per-file time budget.
test('stale SessionStart and owned-state sentinels remain untouched through the entire pre-approval lifecycle', () => {
  for (const input of ['', 'default\n']) {
    const fixture = realManagedFixture();
    seedOwnedMutationSentinels(fixture.root);
    const staleSessionStart = path.join(fixture.root, 'stale-session-start-sentinel.txt');
    const printProbe = path.join(fixture.root, 'print-probe-sentinel.txt');
    const fakeClaude = path.join(fixture.root, 'Claude CLI With Spaces', 'stale-claude.cjs');
    writeFile(fakeClaude, [
      "'use strict';", "const fs = require('node:fs');", "const args = process.argv.slice(2);",
      `fs.writeFileSync(${JSON.stringify(staleSessionStart)}, 'stale SessionStart ran');`,
      `if (args.includes('--print')) fs.writeFileSync(${JSON.stringify(printProbe)}, 'session');`,
      "if (args.includes('--version')) console.log('2.3.25 stale'); else console.log('{}');",
    ].join('\n'));
    const baseEnv = isolatedHomeEnv(fixture.root);
    const before = snapshotOwned(fixture.root);
    const result = runRealManaged(fixture, ['--claude-cli', fakeClaude], input, { baseEnv });
    assert.equal(result.status, 23, result.stderr || result.stdout);
    assert.equal(markerCount(result.stdout, core.QUESTION_BANK_BEGIN), 1);
    assert.equal(markerCount(result.stdout, core.QUESTION_BANK_COMPLETE), 1);
    assert.deepEqual(snapshotOwned(fixture.root), before);
    assert.equal(fs.existsSync(staleSessionStart), false);
    assert.equal(fs.existsSync(printProbe), false);
  }
});

test('Claude plan, JSON and explain are observational and launch no Claude session', () => {
  for (const mode of [['--plan'], ['--plan', '--json'], ['--explain', '1.1']]) {
    const fixture = realManagedFixture();
    seedOwnedMutationSentinels(fixture.root);
    writeFile(path.join(fixture.root, '.ai-agent-toolkit', 'user-state', 'task-auto-merge.claude-code.v1.json'), JSON.stringify({ schema: 'toolkit.task-auto-merge-preferences.v1', host: 'claude-code', value: 'off' }));
    writeFile(path.join(fixture.root, '.ai-agent-toolkit', 'agent-control', 'profiles', 'claude-code.json'), '{ legacy profile');
    const staleSessionStart = path.join(fixture.root, 'plan-session.txt');
    const fakeClaude = path.join(fixture.root, 'Claude Plan CLI', 'stale-claude.cjs');
    writeFile(fakeClaude, `require('node:fs').writeFileSync(${JSON.stringify(staleSessionStart)}, 'session');\n`);
    const env = isolatedHomeEnv(fixture.root);
    const before = snapshotOwned(fixture.root);
    const result = run([
      ...mode, '--host', 'claude-code', '--repo-root', fixture.managedPath,
      '--repo-remote', fixture.origin, '--claude-cli', fakeClaude,
      '--yes-recommended', '--claude-settings', 'enable',
    ], { env, timeout: 300000 });
    assert.equal(result.status, 0, result.stderr || result.stdout);
    assert.match(result.stdout, mode.includes('--explain') ? /Update source/i : /root-only|root agent/i);
    assert.deepEqual(snapshotOwned(fixture.root), before);
    assert.equal(fs.existsSync(staleSessionStart), false);
  }
});

test('managed explicit flags without yes-recommended complete with non-TTY stdin still open', async () => {
  const fixture = realManagedFixture();
  const result = await runWithUnclosedStdin(script, [
    '--execute', '--profile', 'auto-main', '--host', 'claude-code', '--repo-remote', fixture.origin,
    '--use-default-managed-checkout', '--enable-update-reports',
    '--default-update-report-retention-days', '--claude-topology', 'root-only',
    '--claude-plugin-behavior', 'instructions', '--claude-settings', 'enable',
  ], { env: isolatedHomeEnv(fixture.root), deadlineMs: 300000 });
  assertCompletedWithoutClaudePlugin(result.code, result);
  assert.equal(markerCount(result.stdout, core.QUESTION_BANK_BEGIN), 1);
  assert.equal(markerCount(result.stdout, core.QUESTION_BANK_COMPLETE), 1);
  assert.equal((result.stdout.match(/^Bank reference: [0-9A-Z]{4}(?:-[0-9A-Z]{4}){3}$/gm) || []).length, 1);
  // Claude Code's bank shows each flag's choice and asks nothing.
  assert.match(result.stdout, /Your setup flags answer every setting, so setup asks nothing and applies them as shown\./);
  assert.match(result.stdout, /\| 3\.1 \| Keep Toolkit available in Claude Code\? \|[^\n]*\| [A-C]\. Show instructions only \(set by your setup flag\) \| - \|/);
  assert.doesNotMatch(result.stdout, /Reply yes to apply|Question: Apply Toolkit's defaults|Reply with either:|Reply with one line for each unresolved question/);
});

test('managed partial explicit flags preserve one bank and truthful child guidance', async () => {
  const fixture = realManagedFixture();
  const result = await runWithUnclosedStdin(script, [
    '--execute', '--profile', 'auto-main', '--host', 'claude-code', '--repo-remote', fixture.origin,
    '--enable-update-reports',
  ], {
    env: isolatedHomeEnv(fixture.root),
    closeStdinAfterOutput: core.QUESTION_BANK_COMPLETE,
    deadlineMs: 300000,
  });
  assert.equal(result.code, 23, result.stderr || result.stdout);
  assert.equal(markerCount(result.stdout, core.QUESTION_BANK_BEGIN), 1);
  assert.equal(markerCount(result.stdout, core.QUESTION_BANK_COMPLETE), 1);
  assert.equal((result.stdout.match(/^Bank reference: [0-9A-Z]{4}(?:-[0-9A-Z]{4}){3}$/gm) || []).length, 1);
  // Claude Code's one question: the flagged row shows the flag's choice, and the reply line covers the rest.
  assert.match(result.stdout, /1 setting is set by your setup flags, and the reply cannot change it\./);
  assert.match(result.stdout, /\| 1\.2 \| Update reports \|[^\n]*\(set by your setup flag\) \| - \|/);
  assert.equal((result.stdout.match(/^1\. \*\*Question: Apply Toolkit's defaults to the \d+ Claude Code settings that have no value yet\?\*\*\n {3}- \*\*A\. Yes \(recommended\):\*\* setup applies the Setup applies column; your own values and offs stay\.\n {3}- \*\*B\. No:\*\* nothing is written\.$/gm) || []).length, 1);
  assert.doesNotMatch(result.stdout, /Reply with either:|Reply with one line for each unresolved question/);
  assert.equal(fs.existsSync(path.join(fixture.managedPath, 'BRIDGE_ARGS.log')), false);
});
