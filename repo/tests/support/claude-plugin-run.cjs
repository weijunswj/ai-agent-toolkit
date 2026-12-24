'use strict';

// Shared by the Claude plugin helper tests: a private temp folder, JSON writes, the expected version,
// and a helper run with HOME, USERPROFILE and CLAUDE_CONFIG_DIR beside the fake CLI.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');

const { readWhole } = require('./whole-file.cjs');

const repoRoot = path.resolve(__dirname, '..', '..', '..');
const setup = require('../../scripts/setup-claude-toolkit-plugin.cjs');

function tmpRoot() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'claude-toolkit-plugin-'));
}

function writeJson(filePath, value) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
}

function expectedVersion() {
  return setup.readExpectedToolkitVersion(repoRoot);
}

function installedList(options = {}) {
  const version = options.version || expectedVersion();
  return {
    installed: [
      {
        name: setup.TOOLKIT_PLUGIN_NAME,
        marketplace: setup.TOOLKIT_MARKETPLACE_NAME,
        version,
        enabled: options.enabled !== false,
        source: { path: options.sourcePath || repoRoot },
        installPath: options.installPath || repoRoot
      }
    ]
  };
}

// options.clock: the stand-in's steps, not a clock, say when time passes for setup (claude-command-clock.cjs).
// options.reinstallDeadlineMs: the limit for the reinstall behind an update, when the test's own limit in
// options.env is meant for the update alone.
function runSetup(mode, fakeClaudePath, extraArgs = [], options = {}) {
  const { args, spawnOptions } = setupRun(mode, fakeClaudePath, extraArgs, options);
  return spawnSync(process.execPath, args, { ...spawnOptions, encoding: 'utf8' });
}

// The same run beside others: resolves to { status, stdout, stderr }.
function startSetup(mode, fakeClaudePath, extraArgs = [], options = {}) {
  const { args, spawnOptions } = setupRun(mode, fakeClaudePath, extraArgs, options);
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, args, spawnOptions);
    const said = { stdout: '', stderr: '' };
    for (const name of ['stdout', 'stderr']) child[name].setEncoding('utf8').on('data', text => { said[name] += text; });
    child.on('error', reject);
    child.on('close', status => resolve({ status, ...said }));
  });
}

function setupRun(mode, fakeClaudePath, extraArgs, options) {
  // Short fixture-specific mutation deadlines and fast polling keep the
  // verification-driven install/update loops from waiting real minutes.
  const env = {
    CLAUDE_TOOLKIT_CLAUDE_PLUGIN_MUTATION_DEADLINE_MS: '8000',
    CLAUDE_TOOLKIT_CLAUDE_PLUGIN_MUTATION_POLL_MS: '50',
    ...(options.env || process.env),
    HOME: path.dirname(path.resolve(fakeClaudePath)),
    USERPROFILE: path.dirname(path.resolve(fakeClaudePath)),
    CLAUDE_CONFIG_DIR: path.join(path.dirname(path.resolve(fakeClaudePath)), '.claude'),
    TOOLKIT_TEST_FAKE_CLAUDE_DIR: path.dirname(path.resolve(fakeClaudePath)),
    ...(options.reinstallDeadlineMs ? { TOOLKIT_TEST_REINSTALL_DEADLINE_MS: String(options.reinstallDeadlineMs) } : {}),
  };
  const args = [
    ...(options.clock ? ['--require', path.join(__dirname, 'claude-command-clock.cjs')] : []),
    ...(options.reinstallDeadlineMs ? ['--require', path.join(__dirname, 'claude-reinstall-limit.cjs')] : []),
    ...(options.preload ? ['--require', options.preload] : []),
    path.join(repoRoot, 'repo', 'scripts', 'setup-claude-toolkit-plugin.cjs'),
    mode,
    '--json',
    '--repo-root',
    repoRoot,
  ];
  if (options.explicit !== false) args.push('--claude-cli', fakeClaudePath);
  args.push(...extraArgs);
  return { args, spawnOptions: { cwd: options.cwd || repoRoot, timeout: options.timeout || 30000, windowsHide: true, env } };
}

// A fake Claude CLI: plugin list, marketplace add, install, update and uninstall over a state file.
function writeFakeClaude(stateDir, options = {}) {
  const fakeClaudeScript = path.join(stateDir, 'fake-claude.cjs');
  const initialVersion = options.installedVersion || expectedVersion();
  writeJson(path.join(stateDir, 'state.json'), {
    repoRoot: options.initialRepoRoot || (options.initialInstalled ? repoRoot : ''),
    installed: Boolean(options.initialInstalled),
    scope: options.initialInstalled ? 'user' : '',
    version: initialVersion,
    failListRemaining: options.failListTimes || 0,
    marketplaceAddCount: 0,
    installCount: 0,
    updateCount: 0,
    uninstallCount: 0,
    trusted: options.trusted === undefined ? true : options.trusted,
    hooksActive: options.hooksActive === undefined ? true : options.hooksActive,
    cachePath: options.cachePath || ''
  });
  const failMarketplaceAdd = Boolean(options.failMarketplaceAdd);
  const failInstall = Boolean(options.failInstall);
  const failUpdate = Boolean(options.failUpdate);
  const failUninstall = Boolean(options.failUninstall);
  // Lingering fakes finish (or skip) their real work and then stay alive on
  // a timer instead of exiting, exactly like a CLI that has landed its
  // mutation but does not exit cleanly.
  const lingerAfterInstall = Boolean(options.lingerAfterInstall);
  const lingerAfterUpdate = Boolean(options.lingerAfterUpdate);
  // A slow-exiting update lands its state, then exits 0 only after this delay,
  // like a CLI that finishes its real work and takes a moment to shut down.
  const exitDelayAfterUpdateMs = options.exitDelayAfterUpdateMs || 0;
  const installNeverLands = Boolean(options.installNeverLands);
  // A slow install does its work only after this delay, as on a busy computer.
  const installDelayMs = options.installDelayMs || 0;
  const updateSilentNoop = Boolean(options.updateSilentNoop);
  // A plugin list that starts while the install or update is at work reads the state from before it, and answers only
  // once that command has ended (or says it stays) and setup's limit has passed. The command waits for that read, and
  // the list says when the limit passes (claude-command-clock.cjs, which a run with this option loads), so the order
  // never depends on how fast the computer is. 'once' slows that list alone, 'always' every list after it too, 'seen'
  // the first that starts after setup saw the command end. With 'landed' the command makes its change before setup
  // goes on, so the first list, slow as with 'once', shows that change while the command has yet to end.
  const listOutlastsLimit = options.listOutlastsLimit || '';
  const updatedVersion = options.updatedVersion || expectedVersion();
  const exitCodeAfterUpdate = options.exitCodeAfterUpdate || 0;
  fs.writeFileSync(fakeClaudeScript, `
'use strict';

const fs = require('node:fs');
const { readWhole, writeWhole } = require(${JSON.stringify(path.join(__dirname, 'whole-file.cjs'))});

const statePath = ${JSON.stringify(path.join(stateDir, 'state.json'))};
const pidPath = ${JSON.stringify(path.join(stateDir, 'mutation.pid'))};
const args = process.argv.slice(2);

function readState() {
  return JSON.parse(readWhole(statePath));
}

function writeState(state) {
  writeWhole(statePath, JSON.stringify(state, null, 2) + '\\n');
}

const beside = (name) => require('node:path').join(${JSON.stringify(stateDir)}, name);
const pause = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
function waitFor(name, there = () => fs.existsSync(beside(name))) {
  const until = Date.now() + 25000;
  while (!there()) {
    if (Date.now() > until) throw new Error('the fake waited too long for ' + name);
    pause(10);
  }
}
// The command's last step: its state is written.
function commandDone() {
  if (${JSON.stringify(Boolean(listOutlastsLimit))}) fs.writeFileSync(beside('command-done'), '');
}

// The command's program has ended. On Linux it stays as a defunct entry (Z) until setup, which waits for this list, sees it.
function commandEnded() {
  const pid = Number(readWhole(pidPath));
  try { process.kill(pid, 0); } catch { return true; }
  try { return /\\) Z /.test(fs.readFileSync('/proc/' + pid + '/stat', 'utf8')); } catch { return false; }
}
// Says the command is at work: before any state change (except with 'landed'), so a test can check the process was ended.
function commandStarted() {
  fs.writeFileSync(pidPath, String(process.pid));
  if (!${JSON.stringify(Boolean(listOutlastsLimit))}) return;
  process.on('exit', commandDone);
  waitFor('list-read');
}

function linger() {
  commandDone();
  if (${JSON.stringify(Boolean(listOutlastsLimit))}) fs.writeFileSync(beside('command-stays'), '');
  setInterval(() => {}, 1000);
}

if (args[0] === '--version') {
  process.stdout.write('claude 1.0.0 (fake)\\n');
  process.exit(0);
}

if (args[0] === 'plugin' && args[1] === 'marketplace' && args[2] === 'add') {
  if (${JSON.stringify(failMarketplaceAdd)}) {
    process.stderr.write('fake marketplace add failure\\n');
    process.exit(1);
  }
  const state = readState();
  state.repoRoot = args[3];
  state.marketplaceAddCount += 1;
  writeState(state);
  process.exit(0);
}

if (args[0] === 'plugin' && (args[1] === 'install' || args[1] === 'update') && !${JSON.stringify(listOutlastsLimit === 'landed')}) commandStarted();

if (args[0] === 'plugin' && args[1] === 'install') {
  if (${JSON.stringify(failInstall)}) {
    process.stderr.write('fake install failure\\n');
    process.exit(1);
  }
  if (${JSON.stringify(installDelayMs)} > 0) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ${JSON.stringify(installDelayMs)});
  const state = readState();
  state.installCount += 1;
  if (${JSON.stringify(installNeverLands)}) {
    writeState(state);
    linger();
    return;
  }
  state.installed = true;
  if (${JSON.stringify(Boolean(options.corruptSettings))}) {
    const targetDir = ${JSON.stringify(options.corruptSettings === 'project')} ? require('node:path').join(process.cwd(), '.claude') : process.env.CLAUDE_CONFIG_DIR;
    fs.mkdirSync(targetDir, { recursive: true });
    fs.writeFileSync(require('node:path').join(targetDir, 'settings.json'), '{invalid');
  }
  state.version = ${JSON.stringify(updatedVersion)};
  const scopeIndex = args.indexOf('--scope');
  state.scope = scopeIndex !== -1 ? args[scopeIndex + 1] : 'user';
  writeState(state);
  if (${JSON.stringify(listOutlastsLimit === 'landed')}) commandStarted();
  if (${JSON.stringify(lingerAfterInstall)}) {
    linger();
    return;
  }
  process.exit(0);
}

if (args[0] === 'plugin' && args[1] === 'update') {
  if (${JSON.stringify(failUpdate)}) {
    process.stderr.write('fake update failure\\n');
    process.exit(1);
  }
  const state = readState();
  state.updateCount += 1;
  if (${JSON.stringify(updateSilentNoop)}) {
    writeState(state);
    process.exit(0);
  }
  if (!state.installed) {
    process.stderr.write('fake update failure: not installed\\n');
    process.exit(1);
  }
  state.version = ${JSON.stringify(updatedVersion)};
  const scopeIndex = args.indexOf('--scope');
  if (scopeIndex !== -1) state.scope = args[scopeIndex + 1];
  writeState(state);
  if (${JSON.stringify(listOutlastsLimit === 'landed')}) commandStarted();
  if (${JSON.stringify(lingerAfterUpdate)}) {
    linger();
    return;
  }
  if (${JSON.stringify(exitDelayAfterUpdateMs)} > 0) {
    setTimeout(() => process.exit(0), ${JSON.stringify(exitDelayAfterUpdateMs)});
    return;
  }
  process.exit(${JSON.stringify(exitCodeAfterUpdate)});
}

if (args[0] === 'plugin' && (args[1] === 'uninstall' || args[1] === 'remove')) {
  if (${JSON.stringify(failUninstall)}) {
    process.stderr.write('fake uninstall failure\\n');
    process.exit(1);
  }
  const state = readState();
  state.installed = false;
  state.uninstallCount += 1;
  writeState(state);
  process.exit(0);
}

if (args[0] === 'plugin' && args[1] === 'list') {
  const working = fs.existsSync(pidPath);
  const state = readState();
  if (working && ${JSON.stringify(Boolean(listOutlastsLimit))}) {
    const began = fs.existsSync(beside('command-end-seen')) ? 'seen' : fs.existsSync(beside('command-done')) ? 'after' : 'before';
    fs.appendFileSync(beside('lists.log'), began + '\\n');
    const slow = ${JSON.stringify(listOutlastsLimit)} === 'seen' ? began === 'seen' : ${JSON.stringify(listOutlastsLimit === 'always')} || !fs.existsSync(beside('list-read'));
    fs.writeFileSync(beside('list-read'), '');
    if (slow) {
      waitFor('the command to end', () => fs.existsSync(beside('command-stays')) || commandEnded());
      fs.writeFileSync(beside('limit-passed'), '');
    }
  }
  // Transient list failures arm only after a mutation was invoked, so they
  // land inside the verification polling loop rather than failing the
  // initial pre-mutation state read.
  if (state.failListRemaining > 0 && (state.updateCount + state.installCount) > 0) {
    state.failListRemaining -= 1;
    writeState(state);
    process.stderr.write('fake transient plugin list failure\\n');
    process.exit(1);
  }
  const installed = state.installed ? [
    {
      name: ${JSON.stringify(setup.TOOLKIT_PLUGIN_NAME)},
      marketplace: ${JSON.stringify(setup.TOOLKIT_MARKETPLACE_NAME)},
      version: state.version,
      enabled: true,
      scope: state.scope || 'user',
      source: { path: state.repoRoot },
      installPath: state.cachePath || state.repoRoot,
      ...(state.cachePath ? { readFromFolder: state.repoRoot, folderVersion: state.version } : {}),
      trusted: state.trusted,
      hooksActive: state.hooksActive
    }
  ] : [];
  process.stdout.write(JSON.stringify({ installed }) + '\\n');
  process.exit(0);
}

process.stderr.write('unexpected fake claude args: ' + args.join(' ') + '\\n');
process.exit(9);
`, 'utf8');
  return fakeClaudeScript;
}

function readFakeClaudeState(stateDir) {
  return JSON.parse(readWhole(path.join(stateDir, 'state.json')));
}

// Runs the fake's plugin command, holds its write of `fileName` half-way and reads the plugin list there, and
// again once the command has finished. Returns both reads.
async function listWhileHalfWritten(fakeClaude, pluginArgs, fileName, env = process.env, node = process.execPath) {
  const dir = path.dirname(fakeClaude);
  const signals = { HALF_WRITE_OF: fileName, HALF_WRITE_AT: path.join(dir, 'half-written'), HALF_WRITE_GO: path.join(dir, 'go-on') };
  const list = () => spawnSync(process.execPath, [fakeClaude, 'plugin', 'list', '--json'], { encoding: 'utf8', windowsHide: true, env });
  const child = spawn(node, ['--require', path.join(__dirname, 'half-write.cjs'), fakeClaude, 'plugin', ...pluginArgs],
    { stdio: 'ignore', windowsHide: true, env: { ...env, ...signals } });
  let ended = '';
  const over = new Promise((resolve) => {
    child.on('exit', (code, signal) => { ended = `ended with ${code ?? signal}`; resolve(); });
    child.on('error', (error) => { ended = `could not start (${error.code})`; resolve(); });
  });
  while (!fs.existsSync(signals.HALF_WRITE_AT)) {
    if (ended) throw new Error(`the fake ${ended} and never wrote ${fileName}`);
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  const during = list();
  fs.writeFileSync(signals.HALF_WRITE_GO, '');
  await over;
  return { during, after: list() };
}

module.exports = { repoRoot, setup, tmpRoot, writeJson, expectedVersion, installedList, runSetup, startSetup, writeFakeClaude, readFakeClaudeState, listWhileHalfWritten };
