'use strict';

const test = require('node:test');
const control = require('../scripts/toolkit-agent-control.cjs');
const { canonicalPath } = require('../scripts/toolkit-canonical-path.cjs');
const {
  assert, fs, path, tmpRoot, isolatedHomeEnv, writeFile, run,
  createGitBackedSetupRepo, codexConfig, displayedBankReference,
} = require('./toolkit-setup-test-support.cjs');


// Records every Claude invocation, so a test can prove setup launched no session.
function recordingClaude(root) {
  const command = path.join(root, 'Claude CLI With Spaces', 'claude.cjs');
  const log = path.join(root, 'claude-sessions.jsonl');
  writeFile(command, [
    "'use strict';", "const fs = require('node:fs');", "const args = process.argv.slice(2);",
    `fs.appendFileSync(${JSON.stringify(log)}, JSON.stringify({ args }) + '\\n');`,
    "if (args.includes('--version')) { console.log('2.1.999 fixture'); process.exit(0); }",
    "if (args.includes('--print')) { console.log('{}'); process.exit(0); }",
    "process.exit(4);",
  ].join('\n'));
  return { command, log };
}
function sessions(fake) {
  return fs.existsSync(fake.log) ? fs.readFileSync(fake.log, 'utf8').trim().split(/\r?\n/).filter(Boolean).map(JSON.parse) : [];
}
function clearLogs(setupRepo) {
  for (const logName of ['BRIDGE_ARGS.log', 'CLAUDE_PLUGIN_SETUP.log']) {
    const logPath = path.join(setupRepo, logName);
    if (fs.existsSync(logPath)) fs.unlinkSync(logPath);
  }
}
const profileRootOf = (root) => path.join(root, '.ai-agent-toolkit', 'agent-control');

test('recommended Claude execution writes a root-only profile and launches no Claude session', () => {
  const root = tmpRoot();
  const { origin, setupRepo } = createGitBackedSetupRepo(root);
  const fake = recordingClaude(root);
  const result = run([
    '--execute', '--host', 'claude-code', '--repo-root', setupRepo, '--repo-remote', origin,
    '--yes-recommended', '--claude-cli', fake.command, '--claude-plugin-behavior', 'instructions', '--claude-settings', 'keep',
  ], { env: isolatedHomeEnv(root), timeout: 300000 });
  assert.equal(result.status, 0, result.stderr || result.stdout);
  // Root-only is already in place and no Toolkit depth value is left, so the cell reads Keep current.
  assert.match(result.stdout, /\| 2\.1 \| How should Claude Code use agents\? \| Gates: cheaper helpers only; elsewhere every launch cost-checked \| A\. Keep current \| B\. Broader native behaviour \|/);
  assert.doesNotMatch(result.stdout, /Direct Toolkit-managed|toolkit-direct|agent capacity choice|Manual maximum|Capacity mode/i);
  assert.match(result.stdout, /Helper-agent capacity questions shown: no/);
  assert.match(result.stdout, /Selected topology: root-only/);
  assert.equal(sessions(fake).some((entry) => entry.args.includes('--print')), false);
  const profile = JSON.parse(fs.readFileSync(control.profilePath('claude-code', { root: profileRootOf(root) }), 'utf8'));
  assert.equal(profile.topology, control.TOPOLOGIES.ROOT_ONLY);
  assert.equal(profile.capacity_mode, control.CAPACITY_MODES.ROOT_ONLY);
  assert.equal(fs.existsSync(codexConfig(root)), false);
  // The recommended root-only answer no longer sets Toolkit's depth key: nothing is written to the temporary Claude settings.
  assert.match(result.stdout, /Toolkit's old subagent depth setting this run: unchanged; CLAUDE_CODE_MAX_SUBAGENT_SPAWN_DEPTH is not set in your Claude Code user settings, so Claude Code's own subagent limit applies\./);
  assert.equal(fs.existsSync(path.join(root, '.claude', 'settings.json')), false, 'no depth key and no settings file');
  // Root-only with hook activation verified this run: both protections are named.
  assert.match(result.stdout, /Normal folders: every launch, a subagent's included, passes the cost check at the installed Toolkit hook \(verified this run\)\. CLAUDE_CODE_MAX_SUBAGENT_SPAWN_DEPTH is not set in your Claude Code user settings, so Claude Code's own subagent limit applies\./);
  assert.doesNotMatch(result.stdout, /one layer|One-layer/);
});

test('broader-native execution reports Claude Code\'s own limit and retires the value Toolkit used to set', () => {
  const root = tmpRoot();
  const { origin, setupRepo } = createGitBackedSetupRepo(root);
  const fake = recordingClaude(root);
  // The running Claude Code version is pinned (2.1.330), so the AGENTS.md entry id is the same on every computer.
  const env = { ...isolatedHomeEnv(root), CLAUDE_CODE_EXECPATH: path.join(root, 'claude-code', '2.1.330', 'build', 'claude.exe') };
  const base = ['--execute', '--host', 'claude-code', '--repo-root', setupRepo, '--repo-remote', origin,
    '--yes-recommended', '--claude-cli', fake.command, '--claude-plugin-behavior', 'instructions', '--claude-settings', 'keep'];
  const settings = path.join(root, '.claude', 'settings.json');
  assert.equal(run([...base, '--claude-topology', 'root-only'], { env, timeout: 300000 }).status, 0);
  assert.equal(fs.existsSync(settings), false, 'root-only no longer writes the depth key');
  clearLogs(setupRepo);
  // The state an older Toolkit run left: its depth value and the record that it wrote it.
  fs.mkdirSync(path.dirname(settings), { recursive: true });
  fs.writeFileSync(settings, `${JSON.stringify({ env: { CLAUDE_CODE_MAX_SUBAGENT_SPAWN_DEPTH: '1' } }, null, 2)}\n`);
  fs.writeFileSync(path.join(profileRootOf(root), 'claude-subagent-depth.json'), `${JSON.stringify({ schema: 'ai-agent-toolkit.claude-subagent-depth.v2', entries: { [canonicalPath(settings)]: { settings_path: settings, value: '1', created_env: true, created_file: true } } }, null, 2)}\n`);
  const broader = run([...base, '--claude-topology', 'broader-native'], { env, timeout: 300000 });
  assert.equal(broader.status, 0, broader.stderr || broader.stdout);
  assert.match(broader.stdout, /Selected topology: broader-native/);
  assert.doesNotMatch(broader.stdout, /one layer|One-layer/);
  assert.match(broader.stdout, /Toolkit's old subagent depth setting this run: changed; CLAUDE_CODE_MAX_SUBAGENT_SPAWN_DEPTH is not set in your Claude Code user settings, so Claude Code's own subagent limit applies\./);
  assert.match(broader.stdout, /Normal folders: outside Toolkit repos, Claude Code's own rules for a subagent's launches\. CLAUDE_CODE_MAX_SUBAGENT_SPAWN_DEPTH is not set in your Claude Code user settings, so Claude Code's own subagent limit applies\./);
  assert.equal(fs.existsSync(path.join(profileRootOf(root), 'claude-subagent-depth.json')), false, 'the ownership record is gone');
  assert.equal(fs.existsSync(settings), false, 'Toolkit-created settings file is removed');
});

test('the recommended Claude Code settings are written to the temporary Claude settings and turned off again', () => {
  const root = tmpRoot();
  const { origin, setupRepo } = createGitBackedSetupRepo(root);
  const fake = recordingClaude(root);
  // The running Claude Code version is pinned (2.1.330), so the AGENTS.md entry id is the same on every computer.
  const env = { ...isolatedHomeEnv(root), CLAUDE_CODE_EXECPATH: path.join(root, 'claude-code', '2.1.330', 'build', 'claude.exe') };
  const base = ['--execute', '--host', 'claude-code', '--repo-root', setupRepo, '--repo-remote', origin,
    '--yes-recommended', '--claude-cli', fake.command, '--claude-plugin-behavior', 'instructions', '--claude-topology', 'broader-native'];
  const settingsPath = path.join(root, '.claude', 'settings.json');
  const read = () => JSON.parse(fs.readFileSync(settingsPath, 'utf8'));
  const agentsMd = { 'cc-plugin-agents-md@builtin': { options: { instructionFiles: 'claude-md-and-agents-md' } } };
  // A fresh install: the three off rows turn on; model switching is on by default, so nothing is written for it.
  const on = run(base, { env, timeout: 300000 });
  assert.equal(on.status, 0, on.stderr || on.stdout);
  assert.match(on.stdout, /Claude Code settings this run: No AI attribution in commits and pull requests: on \(added by setup\)\./);
  assert.deepEqual(read(), { attribution: false, crossSessionInbound: 'accept', pluginConfigs: agentsMd });
  // A Claude Code run's bank, its Claude Code summary and its plugin summary talk only about Claude Code.
  const section = (start, end) => on.stdout.slice(on.stdout.indexOf(start), on.stdout.indexOf(end, on.stdout.indexOf(start)));
  for (const [start, end] of [['<!-- setup-toolkit-question-bank:begin -->', '<!-- setup-toolkit-question-bank:complete -->'],
    ['## Claude Code agent topology', '## Bridge state'], ['# setup toolkit final summary', '## Install check']]) {
    assert.ok(section(start, end).length > start.length, start);
    assert.doesNotMatch(section(start, end), /codex/i, start);
  }
  clearLogs(setupRepo);
  // Turn off removes three lines and writes false for model switching.
  const off = run([...base, '--claude-settings', 'disable'], { env, timeout: 300000 });
  assert.equal(off.status, 0, off.stderr || off.stdout);
  assert.deepEqual(read(), { switchModelsOnFlag: false });
  clearLogs(setupRepo);
  // All recommended from there: every row is an off you chose, so each keeps it off and nothing is written.
  const allKept = run(base, { env, timeout: 300000 });
  assert.equal(allKept.status, 0, allKept.stderr || allKept.stdout);
  assert.match(allKept.stdout, /\| Claude Code setting: Switch models without asking on a flag\? \| Off \(set by setup\) \| A\. Keep current \| B\. Turn on \|/);
  assert.match(allKept.stdout, /\| Claude Code setting: Read AGENTS\.md \(in all local repos\) too\? \| Off \(you turned it off\) \| A\. Keep current \| B\. Turn on \|/);
  assert.deepEqual(read(), { switchModelsOnFlag: false });
});

test('All recommended applies each Claude Code setting row on its own, and an unreadable settings file is left alone', () => {
  const root = tmpRoot();
  const { origin, setupRepo } = createGitBackedSetupRepo(root);
  const fake = recordingClaude(root);
  // The running Claude Code version is pinned (2.1.330), so the AGENTS.md entry id is the same on every computer.
  const env = { ...isolatedHomeEnv(root), CLAUDE_CODE_EXECPATH: path.join(root, 'claude-code', '2.1.330', 'build', 'claude.exe') };
  const base = ['--execute', '--host', 'claude-code', '--repo-root', setupRepo, '--repo-remote', origin,
    '--yes-recommended', '--claude-cli', fake.command, '--claude-plugin-behavior', 'instructions', '--claude-topology', 'broader-native'];
  const settingsPath = path.join(root, '.claude', 'settings.json');
  const read = () => JSON.parse(fs.readFileSync(settingsPath, 'utf8'));
  // Your own values, your false for model switching included, are kept; only the AGENTS.md row has no value, so it alone is written.
  writeFile(settingsPath, `${JSON.stringify({ attribution: false, crossSessionInbound: 'accept', switchModelsOnFlag: false }, null, 2)}\n`);
  const missingOne = run(base, { env, timeout: 300000 });
  assert.equal(missingOne.status, 0, missingOne.stderr || missingOne.stdout);
  assert.deepEqual(read(), { attribution: false, crossSessionInbound: 'accept', switchModelsOnFlag: false,
    pluginConfigs: { 'cc-plugin-agents-md@builtin': { options: { instructionFiles: 'claude-md-and-agents-md' } } } });
  clearLogs(setupRepo);
  // Keep current on 3.4 with the others on All recommended leaves model switching as it is.
  writeFile(settingsPath, `${JSON.stringify({ switchModelsOnFlag: false }, null, 2)}\n`);
  const kept = run([...base, '--claude-setting', 'switch-models-on-flag=keep'], { env, timeout: 300000 });
  assert.equal(kept.status, 0, kept.stderr || kept.stdout);
  assert.equal(read().switchModelsOnFlag, false);
  assert.equal(read().attribution, false);
  clearLogs(setupRepo);
  // An unreadable file: every row recommends Keep current and nothing is written; the install check asks
  // for the file to be fixed.
  const broken = '{ "theme": ';
  fs.writeFileSync(settingsPath, broken);
  const unreadable = run(base, { env, timeout: 300000 });
  assert.equal(unreadable.status, 24, unreadable.stderr || unreadable.stdout);
  assert.match(unreadable.stdout, /\| Claude Code setting: Switch models without asking on a flag\? \| Could not read \| A\. Keep current \|/);
  assert.match(unreadable.stdout, /Fix the Claude Code user settings file, then run `setup toolkit` again\./);
  assert.equal(fs.readFileSync(settingsPath, 'utf8'), broken);
});

test('each Claude Code setting row is answered on its own: Turn on one, Turn off removes an object form you set, Turn on replaces a different value', () => {
  const root = tmpRoot();
  const { origin, setupRepo } = createGitBackedSetupRepo(root);
  const fake = recordingClaude(root);
  // The running Claude Code version is pinned (2.1.330), so the AGENTS.md entry id is the same on every computer.
  const env = { ...isolatedHomeEnv(root), CLAUDE_CODE_EXECPATH: path.join(root, 'claude-code', '2.1.330', 'build', 'claude.exe') };
  const base = ['--execute', '--host', 'claude-code', '--repo-root', setupRepo, '--repo-remote', origin,
    '--yes-recommended', '--claude-cli', fake.command, '--claude-plugin-behavior', 'instructions', '--claude-topology', 'broader-native', '--claude-settings', 'keep'];
  const settingsPath = path.join(root, '.claude', 'settings.json');
  const read = () => JSON.parse(fs.readFileSync(settingsPath, 'utf8'));
  writeFile(settingsPath, `${JSON.stringify({ theme: 'dark' }, null, 2)}\n`);

  const one = run([...base, '--claude-setting', 'switch-models-on-flag=disable'], { env, timeout: 300000 });
  assert.equal(one.status, 0, one.stderr || one.stdout);
  assert.deepEqual(read(), { theme: 'dark', switchModelsOnFlag: false });
  clearLogs(setupRepo);
  assert.equal(run([...base, '--claude-setting', 'attribution=enable'], { env, timeout: 300000 }).status, 0);
  assert.deepEqual(read(), { theme: 'dark', switchModelsOnFlag: false, attribution: false });
  clearLogs(setupRepo);
  const removed = run([...base, '--claude-setting', 'attribution=disable'], { env, timeout: 300000 });
  assert.equal(removed.status, 0, removed.stderr || removed.stdout);
  assert.deepEqual(read(), { theme: 'dark', switchModelsOnFlag: false });

  // An attribution object you set that hides everything shows as on, and Turn off removes only that key.
  const hidden = { commit: '', pr: '', sessionUrl: false };
  writeFile(settingsPath, `${JSON.stringify({ ...read(), attribution: hidden, crossSessionInbound: 'reject' }, null, 2)}\n`);
  clearLogs(setupRepo);
  const off = run([...base, '--claude-setting', 'attribution=disable'], { env, timeout: 300000 });
  assert.equal(off.status, 0, off.stderr || off.stdout);
  assert.match(off.stdout, /\| Claude Code setting: Hide AI credit in commits\/PRs\? \| On \(already in your settings\) \|/);
  assert.deepEqual(read(), { theme: 'dark', switchModelsOnFlag: false, crossSessionInbound: 'reject' });

  clearLogs(setupRepo);
  const replaced = run([...base, '--claude-setting', 'cross-session-inbound=enable'], { env, timeout: 300000 });
  assert.equal(replaced.status, 0, replaced.stderr || replaced.stdout);
  assert.deepEqual(read(), { theme: 'dark', switchModelsOnFlag: false, crossSessionInbound: 'accept' });
});

test('the retired Toolkit direct topology and capacity flags fail before any setup write', () => {
  const root = tmpRoot();
  const { origin, setupRepo } = createGitBackedSetupRepo(root);
  const fake = recordingClaude(root);
  const base = ['--execute', '--host', 'claude-code', '--repo-root', setupRepo, '--repo-remote', origin, '--yes-recommended', '--claude-cli', fake.command];
  for (const [extra, pattern] of [
    [['--claude-topology', 'toolkit-direct'], /Unsupported --claude-topology choice: toolkit-direct/],
    [['--claude-agent-capacity', 'automatic'], /Unknown argument: --claude-agent-capacity/],
    [['--claude-agent-maximum', '2'], /Unknown argument: --claude-agent-maximum/],
  ]) {
    const result = run([...base, ...extra], { env: isolatedHomeEnv(root), timeout: 300000 });
    assert.notEqual(result.status, 0, extra.join(' '));
    assert.match(`${result.stdout}\n${result.stderr}`, pattern);
  }
  assert.equal(fs.existsSync(control.profilePath('claude-code', { root: profileRootOf(root) })), false);
  assert.equal(sessions(fake).length, 0);
});

test('a piped toolkit-direct answer is not a topology choice and writes nothing', () => {
  const root = tmpRoot();
  const { origin, setupRepo } = createGitBackedSetupRepo(root);
  const fake = recordingClaude(root);
  const argv = ['--execute', '--host', 'claude-code', '--repo-root', setupRepo, '--repo-remote', origin, '--claude-cli', fake.command];
  const shown = run(argv, { env: isolatedHomeEnv(root), timeout: 300000, input: '' });
  assert.equal(shown.status, 23, shown.stderr || shown.stdout);
  const result = run(argv, { env: isolatedHomeEnv(root), timeout: 300000, input: `${displayedBankReference(shown.stdout)}: yes, 2.1=toolkit-direct\n` });
  assert.notEqual(result.status, 0, result.stdout);
  assert.match(`${result.stdout}\n${result.stderr}`, /unavailable choice toolkit-direct for 2\.1/);
  assert.equal(fs.existsSync(control.profilePath('claude-code', { root: profileRootOf(root) })), false);
  assert.equal(sessions(fake).length, 0);
});

test('keep current resolves a stored direct profile to root-only without probing', () => {
  const root = tmpRoot();
  const { origin, setupRepo } = createGitBackedSetupRepo(root);
  const fake = recordingClaude(root);
  const target = control.profilePath('claude-code', { root: profileRootOf(root) });
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, `${JSON.stringify({
    schema: control.SCHEMA, host: 'claude-code', topology: 'claude-toolkit-direct', capacity_mode: control.CAPACITY_MODES.AUTO,
    manual_maximum: 0, worker_estimate_bytes: control.DEFAULT_WORKER_COST, queue_limit: control.MAX_QUEUE, reservation_limit: control.EMERGENCY_WORKER_CEILING,
    controller_version: control.CONTROL_VERSION, enforcement_verified: true, enforcement: 'toolkit-launch-boundary', claude_cli: fake.command,
    resource_counter_verified: true, resource_counter_source: 'proc-meminfo', updated_at: new Date().toISOString(),
  }, null, 2)}\n`);
  const kept = run([
    '--execute', '--host', 'claude-code', '--repo-root', setupRepo, '--repo-remote', origin,
    '--yes-recommended', '--claude-cli', fake.command, '--claude-topology', 'keep', '--claude-plugin-behavior', 'instructions',
  ], { env: isolatedHomeEnv(root), timeout: 300000 });
  // Root-only needs no depth setting any more, so the install check passes with the key absent.
  assert.equal(kept.status, 0, kept.stderr || kept.stdout);
  assert.match(kept.stdout, /Install check: passed\n/);
  assert.match(kept.stdout, /Claude Code depth setting: not set by Toolkit; Claude Code's own subagent limit applies\./);
  assert.match(kept.stdout, /\| 2\.1 \|[^\n]*\| A\. Keep current \(set by your setup flag\) \| - \|/);
  assert.match(kept.stdout, /Selected topology: root-only/);
  assert.equal(sessions(fake).some((entry) => entry.args.includes('--print')), false);
  assert.equal(control.readProfile('claude-code', { root: profileRootOf(root) }).topology, control.TOPOLOGIES.ROOT_ONLY);
});

test('a kept root-only profile becomes the safe root-only policy once current enforcement disappears', () => {
  const root = tmpRoot();
  const { origin, setupRepo } = createGitBackedSetupRepo(root);
  const fake = recordingClaude(root);
  // The running Claude Code version is pinned (2.1.330), so the AGENTS.md entry id is the same on every computer.
  const env = { ...isolatedHomeEnv(root), CLAUDE_CODE_EXECPATH: path.join(root, 'claude-code', '2.1.330', 'build', 'claude.exe') };
  const initial = run([
    '--execute', '--host', 'claude-code', '--repo-root', setupRepo, '--repo-remote', origin,
    '--yes-recommended', '--claude-cli', fake.command, '--claude-topology', 'root-only', '--claude-plugin-behavior', 'instructions',
  ], { env, timeout: 300000 });
  assert.equal(initial.status, 0, initial.stderr || initial.stdout);
  assert.equal(control.readProfile('claude-code', { root: profileRootOf(root) }).supported, true);
  clearLogs(setupRepo);
  const downgraded = run([
    '--execute', '--host', 'claude-code', '--repo-root', setupRepo, '--repo-remote', origin,
    '--yes-recommended', '--claude-cli', fake.command, '--claude-topology', 'keep', '--claude-plugin-behavior', 'instructions',
  ], { env: { ...env, SETUP_FAKE_CLAUDE_TRUST: '0' }, timeout: 300000 });
  assert.equal(downgraded.status, 0, downgraded.stderr || downgraded.stdout);
  assert.match(downgraded.stdout, /safe-root-only/i);
  // The safe fallback reads as expected, never as a failure or as verified.
  assert.match(downgraded.stdout, /Profile outcome this run: safe-root-only: root-only, Toolkit's safe default\. Setup could not verify the installed Toolkit hook this run \(it was just installed, a setting turns hooks off, or its agent hook did not answer a test launch\), so the Toolkit hook keeps root-only\. This is safe; to verify it, run `setup toolkit` again in a new Claude Code session\./);
  // Hook activation unverified this run: the hook is named only conditionally.
  assert.match(downgraded.stdout, /Normal folders: CLAUDE_CODE_MAX_SUBAGENT_SPAWN_DEPTH is not set in your Claude Code user settings, so Claude Code's own subagent limit applies\. The Toolkit hook checks every launch, a subagent's included, once the plugin is installed and active\./);
  assert.doesNotMatch(downgraded.stdout, /verified this run/);
  const read = control.readProfile('claude-code', { root: profileRootOf(root) });
  assert.equal(read.supported, false);
  assert.equal(read.topology, control.TOPOLOGIES.ROOT_ONLY);
  assert.equal(sessions(fake).some((entry) => entry.args.includes('--print')), false);
});

test('kept broader-native survives flag and piped execution without probes', () => {
  const root = tmpRoot();
  const { origin, setupRepo } = createGitBackedSetupRepo(root);
  const fake = recordingClaude(root);
  // The running Claude Code version is pinned (2.1.330), so the AGENTS.md entry id is the same on every computer.
  const env = { ...isolatedHomeEnv(root), CLAUDE_CODE_EXECPATH: path.join(root, 'claude-code', '2.1.330', 'build', 'claude.exe') };
  control.configureProfile('claude-code', { topology: control.TOPOLOGIES.BROADER_NATIVE, capacity_mode: control.CAPACITY_MODES.ROOT_ONLY }, { root: profileRootOf(root) });
  const flagged = run([
    '--execute', '--host', 'claude-code', '--repo-root', setupRepo, '--repo-remote', origin,
    '--claude-cli', fake.command, '--claude-topology', 'keep', '--claude-plugin-behavior', 'instructions', '--yes-recommended',
  ], { env, timeout: 300000 });
  assert.equal(flagged.status, 0, flagged.stderr || flagged.stdout);
  assert.match(flagged.stdout, /Selected topology: broader-native/);
  assert.equal(control.readProfile('claude-code', { root: profileRootOf(root) }).topology, control.TOPOLOGIES.BROADER_NATIVE);
  clearLogs(setupRepo);
  // Piped: every setting already has a value after the first run, so an empty pipe gets the one line and runs
  // setup through; --show-settings shows the bank, and a yes with its displayed reference still works.
  const pipedArgv = ['--execute', '--host', 'claude-code', '--repo-root', setupRepo, '--repo-remote', origin,
    '--claude-cli', fake.command, '--claude-topology', 'keep', '--claude-plugin-behavior', 'instructions'];
  const quiet = run(pipedArgv, { env, timeout: 300000, input: '' });
  assert.equal(quiet.status, 0, quiet.stderr || quiet.stdout);
  assert.match(quiet.stdout, /^Toolkit setup: nothing to change\. To see or change a setting, say show setup settings\.$/m);
  assert.match(quiet.stdout, /Selected topology: broader-native/);
  clearLogs(setupRepo);
  const shown = run([...pipedArgv, '--show-settings'], { env, timeout: 300000, input: '' });
  assert.equal(shown.status, 0, shown.stderr || shown.stdout);
  assert.match(shown.stdout, /no questions: every setting already has a value/);
  clearLogs(setupRepo);
  const piped = run(pipedArgv, { env, timeout: 300000, input: `${displayedBankReference(shown.stdout)}: yes\n` });
  assert.equal(piped.status, 0, piped.stderr || piped.stdout);
  assert.match(piped.stdout, /Selected topology: broader-native/);
  const preserved = control.readProfile('claude-code', { root: profileRootOf(root) });
  assert.equal(preserved.topology, control.TOPOLOGIES.BROADER_NATIVE);
  assert.equal(preserved.capacity_mode, control.CAPACITY_MODES.ROOT_ONLY);
  assert.equal(sessions(fake).length, 0);
});
