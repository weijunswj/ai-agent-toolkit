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
      `  if (acknowledgement !== ${JSON.stringify(options.acknowledgement || 'question-bank-visible')}) process.exit(91);`,
    ]),
    ...(options.workUntil ? [`  while (!fs.existsSync(${JSON.stringify(options.workUntil)})) await new Promise((resolve) => setTimeout(resolve, 20));`] : []),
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
test('oversized receipt, payload, and delegated stdin fail with bounded privacy-safe diagnostics', async () => {
  const controlRoot = tmpRoot();
  const control = createSequencedProtocolFake(controlRoot, { control: `${'x'.repeat(5000)}\n`, awaitAcknowledgement: false });
  await assert.rejects(
    core.runManagedQuestionBankChild(control.scriptPath, control.managedPath, ['--execute'], { timeoutMs: 60000 }),
    /oversized question-bank control receipt/,
  );

  const payloadRoot = tmpRoot();
  const oversizedBank = `${core.QUESTION_BANK_BEGIN}\n${'x'.repeat((1024 * 1024) + 1)}\n${core.QUESTION_BANK_COMPLETE}\n`;
  const payload = createSequencedProtocolFake(payloadRoot, { bank: oversizedBank, awaitAcknowledgement: false });
  await assert.rejects(
    core.runManagedQuestionBankChild(payload.scriptPath, payload.managedPath, ['--execute'], { timeoutMs: 60000 }),
    /oversized question-bank payload/,
  );

  const inputRoot = tmpRoot();
  const input = createSequencedProtocolFake(inputRoot);
  await assert.rejects(
    core.runManagedQuestionBankChild(input.scriptPath, input.managedPath, ['--execute'], { stdinInput: Buffer.alloc((64 * 1024) + 1), timeoutMs: 5000 }),
    /input exceeded the bounded transport limit/,
  );
});

test('the hand-off limit is for the questions: the work after them is never cut off by it', async (t) => {
  const startTimer = globalThis.setTimeout;
  t.mock.timers.enable({ apis: ['setTimeout'] }); // the limit passes when this test says so, once each child has its answer
  const limitMs = 4000;
  const receipt = (event) => `${JSON.stringify({ protocol: core.MANAGED_QUESTION_BANK_PROTOCOL, event, stream: 'stdout', question_count: 1 })}\n`;
  const runs = [
    ['a setup that showed its questions', {}, ['--execute']],
    ['a setup with nothing to change', { control: receipt('setup-nothing-to-change'), chunks: [], acknowledgement: 'setup-nothing-to-change-visible' }, ['--execute']],
    ['a refresh that kept its answers', { control: receipt('refresh-kept-current'), chunks: [], acknowledgement: 'refresh-kept-current-visible' }, ['--refresh']],
  ].map(([input, options, argv]) => {
    const root = tmpRoot();
    const [workUntil, ackLogPath] = [path.join(root, 'work-done'), path.join(root, 'acknowledged')];
    const fake = createSequencedProtocolFake(root, { ...options, ackLogPath, workUntil, exitCode: 0 });
    return { input, workUntil, ackLogPath, ended: core.runManagedQuestionBankChild(fake.scriptPath, fake.managedPath, argv, { timeoutMs: limitMs }).catch((error) => error.message) };
  });
  const until = Date.now() + 60000;
  while (!runs.every((run) => fs.existsSync(run.ackLogPath)) && Date.now() < until) await new Promise((resolve) => startTimer(resolve, 20));
  t.mock.timers.tick(limitMs + 1);
  for (const run of runs) fs.writeFileSync(run.workUntil, '');
  const ended = await Promise.all(runs.map(async (run) => [run.input, await run.ended]));
  assert.deepEqual(ended.filter(([, status]) => status !== 0), []);
});

test('timeout and signal termination have distinct privacy-safe diagnoses', async () => {
  const timeoutRoot = tmpRoot();
  const timeoutFake = createFakeManagedSetupScript(timeoutRoot, { hang: true, emitQuestionBank: false });
  await assert.rejects(
    core.runManagedQuestionBankChild(timeoutFake.scriptPath, timeoutFake.managedPath, ['--execute'], { timeoutMs: 100 }),
    /timed out before the question-bank protocol completed/,
  );

  const signalRoot = tmpRoot();
  const signalFake = createFakeManagedSetupScript(signalRoot, { hang: true, emitQuestionBank: false });
  await assert.rejects(
    core.runManagedQuestionBankChild(signalFake.scriptPath, signalFake.managedPath, ['--execute'], { timeoutMs: 5000, terminateAfterMs: 100 }),
    /terminated by a signal before the question-bank protocol completed/,
  );
});

test('Windows CRLF bank markers are accepted by the documented stdout protocol', () => {
  const { result } = runFake();
  assert.equal(result.status, 23, result.stderr || result.stdout);
  assert.match(result.stdout, /question-bank:begin -->\r?\n/);
  assert.match(result.stdout, /question-bank:complete -->/);
});

test('real active-to-managed Claude route shows one complete bank then pauses on empty input with zero writes', () => {
  const fixture = realManagedFixture();
  const result = runRealManaged(fixture, [], '');
  assert.equal(result.status, 23, result.stderr || result.stdout);
  assert.equal(markerCount(result.stdout, core.QUESTION_BANK_BEGIN), 1);
  assert.equal(markerCount(result.stdout, core.QUESTION_BANK_COMPLETE), 1);
  assert.equal(fs.existsSync(path.join(fixture.managedPath, 'BRIDGE_ARGS.log')), false);
  assert.equal(fs.existsSync(path.join(fixture.managedPath, 'CLAUDE_PLUGIN_SETUP.log')), false);
  assert.equal(fs.existsSync(codexConfig(fixture.root)), false);
});
