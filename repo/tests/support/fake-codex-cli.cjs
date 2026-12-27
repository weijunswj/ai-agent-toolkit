'use strict';

// The fake Codex CLI the Codex setup tests run setup against, and the helpers that build its
// Codex home: an installed plugin cache, the fake CLI state and a setup --write run.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const repoRoot = path.resolve(__dirname, '..', '..', '..');
const setup = require('../../scripts/setup-codex-toolkit-plugin.cjs');

function tmpRoot() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'codex-toolkit-plugin-'));
}

function writeJson(filePath, value) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
}

function copyPath(sourcePath, targetPath, { materialiseSkills = false } = {}) {
  if (!fs.existsSync(sourcePath)) return;
  const stat = fs.statSync(sourcePath);
  if (stat.isDirectory()) {
    if (path.basename(sourcePath) === 'skills' && !materialiseSkills) {
      try {
        fs.mkdirSync(path.dirname(targetPath), { recursive: true });
        fs.symlinkSync(sourcePath, targetPath, process.platform === 'win32' ? 'junction' : 'dir');
        return;
      } catch (error) {
        if (error.code !== 'EEXIST') throw error;
      }
    }
    fs.cpSync(sourcePath, targetPath, { recursive: true });
  } else if (stat.isFile()) {
    fs.mkdirSync(path.dirname(targetPath), { recursive: true });
    fs.copyFileSync(sourcePath, targetPath);
  }
}

function copyPackageFingerprint(sourceRoot, cacheRoot, options = {}) {
  for (const relPath of setup.CACHE_FINGERPRINT_PATHS) {
    copyPath(path.join(sourceRoot, ...relPath.split('/')), path.join(cacheRoot, ...relPath.split('/')));
  }
  for (const relDir of setup.CACHE_FINGERPRINT_DIRS) {
    copyPath(path.join(sourceRoot, ...relDir.split('/')), path.join(cacheRoot, ...relDir.split('/')), options);
  }
}

function writeInstalledCache(codexHome, options = {}) {
  const version = options.version || setup.EXPECTED_TOOLKIT_VERSION;
  const root = path.join(codexHome, 'plugins', 'cache', 'ai-agent-toolkit-local', 'ai-agent-toolkit', version);
  copyPackageFingerprint(repoRoot, root, { materialiseSkills: options.readableBundle === true });
  // A plain copy is what Codex installs by itself: no Windows hook launchers or runtime metadata.
  if (process.platform === 'win32' && !options.plain) setup.prepareInstalledSessionStart(root);
  if (version !== setup.EXPECTED_TOOLKIT_VERSION) {
    const manifestPath = path.join(root, '.codex-plugin', 'plugin.json');
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    manifest.version = version;
    writeJson(manifestPath, manifest);
  }
  if (options.omitSessionStart) {
    writeJson(path.join(root, '.codex-plugin', 'hooks', 'hooks.json'), { hooks: {} });
  }
  if (options.staleBridgeScript) {
    fs.writeFileSync(path.join(root, 'repo', 'scripts', 'toolkit-local-bridge.cjs'), '// stale cached bridge script\n', 'utf8');
  }
  return root;
}

// Fake Codex CLI modelled on the qualified desktop app-server CLI 0.163.0-alpha.10.2 behaviour:
// same-source `marketplace add` is an idempotent no-op (alreadyAdded true); a same-name add from a
// different source exits 1 without changing config or cache; `marketplace remove` drops only the
// marketplace section; `plugin remove` drops the plugin section and its cache.
const FAKE_CONFIG_PREFIX = '# user-owned comment\nmodel = "user-model"\n\n[marketplaces.unrelated-local]\nsource_type = "local"\nsource = "C:/unrelated"\n\n[plugins."other@unrelated-local"]\nenabled = false\n';

function writeFakeCodex(codexHome, options = {}) {
  const fakeCodexScript = path.join(codexHome, 'fake-codex.cjs');
  const expectedToolkitVersion = setup.EXPECTED_TOOLKIT_VERSION;
  const initialMarketplaceRoot = options.initialMarketplaceRoot !== undefined
    ? options.initialMarketplaceRoot
    : (options.initialInstalled ? repoRoot : '');
  writeJson(path.join(codexHome, 'state.json'), {
    marketplaceRoot: initialMarketplaceRoot,
    installed: Boolean(options.initialInstalled),
    // Marketplaces of the user: [{ name, source }], and without a source Codex's own copy of a repository.
    others: options.others || [],
    calls: []
  });
  fs.writeFileSync(fakeCodexScript, `
'use strict';

const fs = require('node:fs');
const path = require('node:path');

const codexHome = process.env.CODEX_HOME;
const statePath = path.join(codexHome, 'state.json');
const configPath = path.join(codexHome, 'config.toml');
const args = process.argv.slice(2);
fs.appendFileSync(path.join(codexHome, 'all-calls.log'), args.join(' ') + '\\n');
if (args[0] === 'app-server') {
  require('node:readline').createInterface({ input: process.stdin }).on('line', line => {
    const request = JSON.parse(line);
    if (request.method === 'initialize') process.stdout.write(JSON.stringify({ id: request.id, result: {} }) + '\\n');
    if (request.method === 'config/read') process.stdout.write(JSON.stringify({ id: request.id, ...(${JSON.stringify(Boolean(options.rejectConfigLoad))} ? { error: { message: 'agents.max_concurrent_threads_per_session must be at least 1' } } : { result: { config: {} } }) }) + '\\n');
  });
  return;
}
const omitSessionStart = ${JSON.stringify(Boolean(options.omitSessionStart))};
const installDelayMs = ${JSON.stringify(options.installDelayMs || 0)};
// plugin add exits 0 once it has installed (after exitAfterInstallMs, if set), like a
// normal CLI; hangAfterInstall keeps it running instead, like a CLI that never exits.
const hangAfterInstall = ${JSON.stringify(Boolean(options.hangAfterInstall))};
const exitAfterInstallMs = ${JSON.stringify(options.exitAfterInstallMs || 0)};
// A plugin list that starts while plugin add is at work reads the state from before it, and answers only once the
// add has ended and setup's limit has passed. The add waits for that read, and this list says when the limit passes
// (codex-add-clock.cjs, which a run with this option loads), so the order never depends on how fast the computer is.
// 'once' slows that list alone, 'always' every list after it too, 'seen' the first that starts after setup saw the add end.
// With 'seen' the first list answers at once and setup then looks at the installed files, so the add changes nothing until
// the second list starts: that look is over by then.
const listOutlastsLimit = ${JSON.stringify(options.listOutlastsLimit || '')};
const addedVersion = ${JSON.stringify(options.addedVersion || '')};
const exitCodeAfterInstall = ${JSON.stringify(options.exitCodeAfterInstall || 0)};
const addLandsNothing = ${JSON.stringify(Boolean(options.addLandsNothing))};
// Which lists fail once an add is at work: '', 'slow' (only the one that outlasts the limit), 'later' (each after the
// first) or 'all'.
const listsFail = ${JSON.stringify(options.listsFail || '')};
const beside = (name) => path.join(codexHome, name);
const pause = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
function waitFor(name, there = () => fs.existsSync(beside(name))) {
  const until = Date.now() + 25000;
  while (!there()) {
    if (Date.now() > until) throw new Error('the fake waited too long for ' + name);
    pause(10);
  }
}
// The add's program has ended. On Linux it stays as a defunct entry (Z) until setup, which waits for this list, sees it.
function addEnded() {
  const pid = Number(fs.readFileSync(beside('add-started'), 'utf8'));
  if (!pid) return false;
  try { process.kill(pid, 0); } catch { return true; }
  try { return /\\) Z /.test(fs.readFileSync('/proc/' + pid + '/stat', 'utf8')); } catch { return false; }
}
const configPrefix = ${JSON.stringify(FAKE_CONFIG_PREFIX)};
const behaviour = ${JSON.stringify(options.behaviour || {})};

function readState() {
  return JSON.parse(fs.readFileSync(statePath, 'utf8'));
}

function renderConfig(state) {
  let text = configPrefix;
  if (state.marketplaceRoot) {
    text += '\\n[marketplaces.ai-agent-toolkit-local]\\nsource_type = ' + JSON.stringify(behaviour.configSourceType || 'local') + '\\nsource = ' + JSON.stringify(behaviour.configSourceOverride || state.marketplaceRoot) + '\\n';
    if (behaviour.duplicateConfigSection) text += '\\n[marketplaces."ai-agent-toolkit-local"]\\nsource_type = "local"\\nsource = ' + JSON.stringify(state.marketplaceRoot) + '\\n';
  }
  for (const other of state.others) text += '\\n[marketplaces.' + other.name + ']\\n' + (other.source ? 'source_type = "local"\\nsource = ' + JSON.stringify(other.source) : 'source_type = "git"\\nsource = "https://example.com/' + other.name + '.git"') + '\\n';
  if (state.installed) text += '\\n[plugins."ai-agent-toolkit@ai-agent-toolkit-local"]\\nenabled = true\\n';
  fs.writeFileSync(configPath, text);
}

function writeState(state) {
  fs.writeFileSync(statePath, JSON.stringify(state, null, 2) + '\\n');
  renderConfig(state);
}

function recordCall(state) {
  state.calls.push(args.filter((arg) => arg !== '--json').join(' '));
}

function sameRoot(left, right) {
  const norm = (value) => path.resolve(String(value || '')).toLowerCase();
  return norm(left) === norm(right);
}

function writeJson(value) {
  process.stdout.write(JSON.stringify(value, null, 2) + '\\n');
}

function copyPath(sourcePath, targetPath) {
  if (!fs.existsSync(sourcePath)) return;
  const stat = fs.statSync(sourcePath);
  if (stat.isDirectory()) {
    if (path.basename(sourcePath) === 'skills') {
      try {
        fs.mkdirSync(path.dirname(targetPath), { recursive: true });
        fs.symlinkSync(sourcePath, targetPath, process.platform === 'win32' ? 'junction' : 'dir');
        return;
      } catch (error) {
        if (error.code !== 'EEXIST') throw error;
      }
    }
    fs.cpSync(sourcePath, targetPath, { recursive: true });
  } else if (stat.isFile()) {
    fs.mkdirSync(path.dirname(targetPath), { recursive: true });
    fs.copyFileSync(sourcePath, targetPath);
  }
}

function copyPackageFingerprint(repoRoot, cacheRoot) {
  const files = ${JSON.stringify(setup.CACHE_FINGERPRINT_PATHS)};
  const dirs = ${JSON.stringify(setup.CACHE_FINGERPRINT_DIRS)};
  for (const relPath of files) copyPath(path.join(repoRoot, ...relPath.split('/')), path.join(cacheRoot, ...relPath.split('/')));
  for (const relPath of dirs) copyPath(path.join(repoRoot, ...relPath.split('/')), path.join(cacheRoot, ...relPath.split('/')));
}

function installCache(repoRoot, withoutHooks, withoutScript) {
  const root = path.join(codexHome, 'plugins', 'cache', 'ai-agent-toolkit-local', 'ai-agent-toolkit', ${JSON.stringify(expectedToolkitVersion)});
  // Publish the finished cache in one rename so a concurrent setup poll never sees a partial cache.
  const staging = root + '.staging';
  fs.rmSync(staging, { recursive: true, force: true });
  copyPackageFingerprint(repoRoot, staging);
  if (withoutHooks) {
    fs.writeFileSync(path.join(staging, '.codex-plugin', 'hooks', 'hooks.json'), JSON.stringify({ hooks: {} }, null, 2) + '\\n');
  }
  if (withoutScript) fs.rmSync(path.join(staging, 'repo', 'scripts', 'toolkit-agent-control.cjs'));
  fs.rmSync(root, { recursive: true, force: true });
  fs.renameSync(staging, root);
}

function fail(message) {
  process.stderr.write('Error: ' + message + '\\n' + (behaviour.failSays ? behaviour.failSays + '\\n' : ''));
  process.exit(1);
}

if (args[0] === '__render-config') {
  renderConfig(readState());
  process.exit(0);
}

if (args[0] === 'plugin' && args[1] === '--help') {
  process.stdout.write('Manage Codex plugins\\n');
  process.exit(0);
}

// As Codex does: while the folder of a marketplace holds no marketplace file, it prints no list.
const folderOf = (other) => other.source || path.join(codexHome, '.tmp', 'marketplaces', other.name);
function needsFolder(state, what) {
  const all = [...(behaviour.listsNeedFolder && state.marketplaceRoot ? [['ai-agent-toolkit-local', state.marketplaceRoot]] : []), ...state.others.map((other) => [other.name, folderOf(other)])];
  const bad = all.filter(([, root]) => !['.agents', '.claude-plugin'].some((folder) => fs.existsSync(path.join(root, folder, folder === '.agents' ? 'plugins' : '', 'marketplace.json'))));
  if (bad.length) fail(what + ':' + bad.map(([name, root]) => '\\n- \x60' + name + '\x60 at ' + root + ': marketplace root does not contain a supported manifest').join(''));
}

if (args[0] === 'plugin' && args[1] === 'marketplace' && args[2] === 'list') {
  const state = readState();
  needsFolder(state, 'failed to load marketplace(s)');
  if (behaviour.atSecondList) { // what something else does between two looks of one setup run
    fs.appendFileSync(beside('marketplace-lists.log'), 'x');
    if (fs.statSync(beside('marketplace-lists.log')).size === 2) {
      if (behaviour.atSecondList === 'fails') fail('marketplace list unavailable');
      if (behaviour.atSecondList === 'saves') fs.appendFileSync(path.join(codexHome, 'config.toml'), '\\n[tui]\\ntheme = "other"\\n');
      else { state.marketplaceRoot = behaviour.atSecondList === 'removes' ? '' : behaviour.atSecondList; writeState(state); }
    }
  }
  if (behaviour.marketplaceListFails) fail('marketplace list unavailable');
  const marketplaces = [{ name: 'unrelated-local', root: 'C:/unrelated' }];
  if (state.marketplaceRoot) {
    const entry = { name: 'ai-agent-toolkit-local', root: state.marketplaceRoot };
    if (behaviour.marketplaceListExtraKey) entry.sourceKind = 'unexpected';
    marketplaces.unshift(entry);
    if (behaviour.duplicateMarketplaceEntry) marketplaces.push({ name: 'ai-agent-toolkit-local', root: state.marketplaceRoot });
  }
  writeJson({ marketplaces });
  process.exit(0);
}

if (args[0] === 'plugin' && args[1] === 'marketplace' && args[2] === 'add') {
  const state = readState();
  recordCall(state);
  fs.writeFileSync(statePath, JSON.stringify(state, null, 2) + '\\n');
  const requested = path.resolve(args[3]);
  if (behaviour.marketplaceAddFails) fail('marketplace add refused by fixture');
  if ((state.addFailures || 0) < (behaviour.marketplaceAddFailCount || 0)) {
    state.addFailures = (state.addFailures || 0) + 1;
    fs.writeFileSync(statePath, JSON.stringify(state, null, 2) + '\\n');
    fail('marketplace add interrupted by fixture');
  }
  if (behaviour.marketplaceAddFailsForRoot && sameRoot(requested, behaviour.marketplaceAddFailsForRoot)) fail('marketplace add refused for this source by fixture');
  if (state.marketplaceRoot && !sameRoot(state.marketplaceRoot, requested)) {
    fail("marketplace 'ai-agent-toolkit-local' is already added from a different source; remove it before adding this source");
  }
  const alreadyAdded = Boolean(state.marketplaceRoot);
  if (behaviour.marketplaceAddExitsAfterEffect) {
    state.marketplaceRoot = requested;
    writeState(state);
    fail('marketplace add lost its connection after writing config');
  }
  if (!alreadyAdded) {
    state.marketplaceRoot = behaviour.marketplaceAddBindsElsewhere || requested;
    writeState(state);
  }
  writeJson({ marketplaceName: 'ai-agent-toolkit-local', installedRoot: requested, alreadyAdded });
  process.exit(0);
}

if (args[0] === 'plugin' && args[1] === 'marketplace' && args[2] === 'remove') {
  const state = readState();
  recordCall(state);
  if (args[3] !== 'ai-agent-toolkit-local') {
    const kept = state.others.filter((other) => other.name !== args[3]);
    if (kept.length === state.others.length) fail('marketplace \x60' + args[3] + '\x60 is not configured or installed');
    state.others = kept;
    writeState(state);
    writeJson({ marketplaceName: args[3], installedRoot: null });
    process.exit(0);
  }
  fs.writeFileSync(statePath, JSON.stringify(state, null, 2) + '\\n');
  if (!state.marketplaceRoot) fail('marketplace \\x60ai-agent-toolkit-local\\x60 is not configured or installed');
  if (behaviour.marketplaceRemoveFails) fail('marketplace remove refused by fixture');
  state.marketplaceRoot = '';
  if (behaviour.marketplaceRemoveDropsPlugin) {
    state.installed = false;
    fs.rmSync(path.join(codexHome, 'plugins', 'cache', 'ai-agent-toolkit-local'), { recursive: true, force: true });
  }
  writeState(state);
  if (behaviour.marketplaceRemoveExitsAfterEffect) fail('marketplace remove lost its connection after writing config');
  writeJson({ marketplaceName: 'ai-agent-toolkit-local', installedRoot: null });
  process.exit(0);
}

if (args[0] === 'plugin' && args[1] === 'marketplace' && args[2] === 'upgrade') {
  const state = readState();
  recordCall(state);
  fs.writeFileSync(statePath, JSON.stringify(state, null, 2) + '\\n');
  const other = state.others.find(({ name, source }) => name === args[3] && !source);
  if (!other) fail('marketplace \x60' + args[3] + '\x60 is not configured as a Git marketplace');
  fs.mkdirSync(path.join(folderOf(other), '.claude-plugin'), { recursive: true });
  fs.writeFileSync(path.join(folderOf(other), '.claude-plugin', 'marketplace.json'), JSON.stringify({ name: other.name, plugins: [] }));
  writeJson({ selectedMarketplaces: [other.name], upgradedRoots: [folderOf(other)], errors: [] });
  process.exit(0);
}

if (args[0] === 'plugin' && args[1] === 'list') {
  const state = readState();
  needsFolder(state, 'failed to load configured marketplace snapshot(s)');
  if (fs.existsSync(beside('add-started'))) {
    const began = fs.existsSync(beside('add-end-seen')) ? 'seen' : fs.existsSync(beside('add-done')) ? 'after' : 'before';
    fs.appendFileSync(beside('lists.log'), began + '\\n');
    const first = !fs.existsSync(beside('list-read'));
    const slow = listOutlastsLimit === 'seen' ? began === 'seen' : Boolean(listOutlastsLimit) && (first || listOutlastsLimit === 'always');
    fs.writeFileSync(beside(first ? 'list-read' : 'list-read-again'), '');
    if (slow) {
      if (hangAfterInstall) waitFor('add-done');
      else { waitFor('the add to end', addEnded); fs.writeFileSync(beside('add-gone'), ''); }
      fs.writeFileSync(beside('limit-passed'), '');
    }
    if (listsFail === 'all' || (listsFail === 'slow' && slow) || (listsFail === 'later' && !first)) fail('plugin list refused by fixture');
  }
  if (behaviour.listPrintsNothing) process.exit(0);
  const visible = state.installed && state.marketplaceRoot;
  const second = { pluginId: 'ai-agent-toolkit@ai-agent-toolkit-local', name: 'ai-agent-toolkit', marketplaceName: 'ai-agent-toolkit-local', version: '1.0.0', installed: true, enabled: true };
  writeJson({
    installed: visible ? [
      ...(behaviour.listsTwoCopies ? [second] : []),
      {
        pluginId: 'ai-agent-toolkit@ai-agent-toolkit-local',
        name: 'ai-agent-toolkit',
        marketplaceName: 'ai-agent-toolkit-local',
        version: state.installedVersion || ${JSON.stringify(expectedToolkitVersion)},
        installed: true,
        enabled: true,
        authPolicy: 'ON_USE',
        source: {
          source: 'local',
          path: state.marketplaceRoot
        },
        marketplaceSource: {
          sourceType: 'local',
          source: behaviour.pluginMarketplaceSourceOverride || state.marketplaceRoot
        }
      }
    ] : [],
    available: []
  });
  process.exit(0);
}

if (args[0] === 'plugin' && args[1] === 'add') {
  const startState = readState();
  recordCall(startState);
  // The first addsLandNothing adds end well and install nothing; the first brokenAdds leave a copy without its
  // hooks and end with an error, as an add that was stopped part-way does. The first addsMissScript adds end
  // the same way and leave a copy with good hooks that misses one script.
  const adds = startState.calls.filter((call) => call.startsWith('plugin add ')).length;
  const broken = adds <= (behaviour.brokenAdds || 0);
  const missesScript = adds <= (behaviour.addsMissScript || 0);
  const landsNothing = addLandsNothing || adds <= (behaviour.addsLandNothing || 0);
  fs.writeFileSync(statePath, JSON.stringify(startState, null, 2) + '\\n');
  fs.writeFileSync(beside('add-started'), String(process.pid));
  const addDone = () => fs.writeFileSync(beside('add-done'), '');
  process.on('exit', addDone);
  if (listOutlastsLimit) waitFor(listOutlastsLimit === 'seen' ? 'list-read-again' : 'list-read');
  if (!startState.marketplaceRoot) fail('plugin marketplace ai-agent-toolkit-local is not configured');
  if (behaviour.pluginAddFails) fail('plugin add refused by fixture');
  const finishInstall = () => {
    if (landsNothing && !hangAfterInstall) return process.exit(0);
    if (landsNothing) { addDone(); return setInterval(() => {}, 1000); }
    const state = readState();
    installCache(state.marketplaceRoot, omitSessionStart || broken, missesScript);
    state.installed = true;
    state.installedVersion = addedVersion || ${JSON.stringify(expectedToolkitVersion)};
    writeState(state);
    addDone();
    process.stdout.write(JSON.stringify({ pluginId: args[2], authPolicy: 'ON_USE' }) + '\\n');
    if (hangAfterInstall) setInterval(() => {}, 1000);
    else setTimeout(() => process.exit(broken || missesScript ? 1 : exitCodeAfterInstall), exitAfterInstallMs);
  };
  if (installDelayMs > 0) setTimeout(finishInstall, installDelayMs);
  else finishInstall();
  return;
}

if (args[0] === 'plugin' && args[1] === 'remove') {
  const state = readState();
  recordCall(state);
  // Codex deletes the files of a copy first and its config entry last. One stopped between them leaves a listed copy
  // with a part of its files.
  if (behaviour.firstRemoveStopsPartWay && !state.removeCount) {
    state.removeCount = 1;
    writeState(state);
    const versions = path.join(codexHome, 'plugins', 'cache', 'ai-agent-toolkit-local', 'ai-agent-toolkit');
    for (const version of fs.readdirSync(versions)) fs.rmSync(path.join(versions, version, 'repo', 'scripts'), { recursive: true, force: true });
    fail('plugin remove stopped by fixture');
  }
  state.installed = false;
  state.removeCount = (state.removeCount || 0) + 1;
  writeState(state);
  fs.rmSync(path.join(codexHome, 'plugins', 'cache', 'ai-agent-toolkit-local', 'ai-agent-toolkit'), { recursive: true, force: true });
  writeJson({ pluginId: args[2], name: 'ai-agent-toolkit', marketplaceName: 'ai-agent-toolkit-local' });
  process.exit(0);
}

process.stderr.write('unexpected fake codex args: ' + args.join(' ') + '\\n');
process.exit(9);
`, 'utf8');
  if (options.installedVersion) {
    const statePath = path.join(codexHome, 'state.json');
    const state = JSON.parse(fs.readFileSync(statePath, 'utf8'));
    state.installedVersion = options.installedVersion;
    writeJson(statePath, state);
  }
  // Keep a config a test wrote itself; otherwise start from the fake CLI's own rendering.
  if (!fs.existsSync(path.join(codexHome, 'config.toml'))) {
    const rendered = spawnSync(process.execPath, [fakeCodexScript, '__render-config'], {
      env: { ...process.env, CODEX_HOME: codexHome },
      encoding: 'utf8',
      windowsHide: true
    });
    assert.equal(rendered.status, 0, rendered.stderr);
  }
  return fakeCodexScript;
}

// No folder of PATH that holds a Codex, so a test whose stand-in is refused or too slow never finds the real one.
function pathWithoutCodex() {
  const holdsCodex = (folder) => {
    try { return fs.readdirSync(folder).some((name) => /^codex(?:\.\w+)?$/i.test(name)); } catch { return false; }
  };
  return (process.env.PATH || '').split(path.delimiter).filter((folder) => folder && !holdsCodex(folder)).join(path.delimiter);
}
const NO_REAL_CODEX = { PATH: pathWithoutCodex(), CODEX_CLI_PATH: '' };

function readFakeState(codexHome) {
  return JSON.parse(fs.readFileSync(path.join(codexHome, 'state.json'), 'utf8'));
}

function runSetupWrite(codexHome, fakeCodexPath, options = {}) {
  const args = [
    ...(options.preload ? ['--require', path.join(__dirname, options.preload)] : []),
    path.join(repoRoot, 'repo', 'scripts', 'setup-codex-toolkit-plugin.cjs'),
    '--write'
  ];
  if (options.json !== false) args.push('--json');
  args.push(
    '--repo-root',
    repoRoot,
    '--codex-home',
    codexHome,
    '--codex-cli',
    fakeCodexPath,
    ...(options.extraArgs || [])
  );
  return spawnSync(process.execPath, args, {
    cwd: repoRoot,
    env: {
      ...process.env,
      ...NO_REAL_CODEX,
      CODEX_HOME: codexHome,
      // The stale-cache reinstall's add phase took up to 1.5 s idle, 3.8 s with
      // every core busy and 10.9 s with twice as many busy processes as cores on
      // a 16-core Windows computer; 30 s is about 2.8 times the worst. Polling stops
      // once the install verifies, so a fast run never waits for this. A test of
      // the deadline itself passes its own short addDeadlineMs.
      CODEX_TOOLKIT_CODEX_PLUGIN_ADD_DEADLINE_MS: options.addDeadlineMs || '30000',
      CODEX_TOOLKIT_CODEX_PLUGIN_ADD_POLL_MS: '50'
    },
    encoding: 'utf8',
    // Slow Windows runners have needed more than 10 s here; a kill leaves status null, so allow a minute.
    timeout: options.timeout || 60000,
    windowsHide: true
  });
}

function treeDigest(root) {
  const crypto = require('node:crypto');
  const hash = crypto.createHash('sha256');
  let rootStat;
  try {
    rootStat = fs.lstatSync(root);
  } catch {
    return 'absent';
  }
  if (rootStat.isSymbolicLink()) return `link:${fs.readlinkSync(root)}`;
  if (!rootStat.isDirectory()) return `file:${crypto.createHash('sha256').update(fs.readFileSync(root)).digest('hex')}`;
  const stack = [root];
  const entries = [];
  while (stack.length) {
    const current = stack.pop();
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      const absPath = path.join(current, entry.name);
      const relPath = path.relative(root, absPath).replace(/\\/g, '/');
      if (entry.isDirectory()) {
        entries.push(`${relPath}/`);
        stack.push(absPath);
      } else if (entry.isFile()) {
        entries.push(`${relPath}:${crypto.createHash('sha256').update(fs.readFileSync(absPath)).digest('hex')}`);
      }
    }
  }
  hash.update(entries.sort().join('\n'));
  return hash.digest('hex');
}

function writeOldMarketplace(root) {
  writeJson(path.join(root, '.agents', 'plugins', 'marketplace.json'), {
    name: 'ai-agent-toolkit-local',
    plugins: [{ name: 'ai-agent-toolkit', source: { source: 'local', path: '.' }, policy: { installation: 'AVAILABLE', authentication: 'ON_USE' } }]
  });
  return root;
}

// The whole result for an assertion message, so a killed or failed spawn is diagnosable.
function describeRun(result) {
  return `status=${result.status} signal=${result.signal} error=${result.error ? result.error.message : 'none'}\n${result.stdout}\n${result.stderr}`;
}

function runSetupVerify(codexHome, fakeCodexPath, extraEnv = {}) {
  const args = [
    path.join(repoRoot, 'repo', 'scripts', 'setup-codex-toolkit-plugin.cjs'),
    '--verify',
    '--repo-root',
    repoRoot,
    '--codex-home',
    codexHome
  ];

  if (fakeCodexPath) {
    args.push('--codex-cli', fakeCodexPath);
  }

  return spawnSync(process.execPath, args, {
    cwd: repoRoot,
    env: {
      ...process.env,
      ...NO_REAL_CODEX,
      CODEX_HOME: codexHome,
      ...extraEnv
    },
    encoding: 'utf8',
    timeout: 60000, // as for a write
    windowsHide: true
  });
}

// Marketplace-source binding safety scenarios: a Codex home with an optional installed cache, the
// fake CLI and a sentinel file, plus readers for the calls the fake CLI recorded and the journal.
const PLUGIN_REMOVE_CALL = 'plugin remove ai-agent-toolkit@ai-agent-toolkit-local';
const PLUGIN_ADD_CALL = 'plugin add ai-agent-toolkit@ai-agent-toolkit-local';

function bindingScenario(options = {}) {
  const codexHome = tmpRoot();
  const cacheBase = path.join(codexHome, 'plugins', 'cache', 'ai-agent-toolkit-local');
  if (options.installed || options.cacheOnly) {
    const cacheRoot = writeInstalledCache(codexHome, { version: options.installedVersion, plain: options.plainCache, omitSessionStart: options.brokenHooks });
    if (options.staleCache) fs.appendFileSync(path.join(cacheRoot, 'repo', 'scripts', 'toolkit-agent-control.cjs'), '\n// stale cache\n');
  }
  const sentinel = path.join(codexHome, 'user-owned-sentinel.txt');
  fs.writeFileSync(sentinel, 'unchanged\n');
  const fakeCodex = writeFakeCodex(codexHome, {
    initialInstalled: Boolean(options.installed),
    initialMarketplaceRoot: options.marketplaceRoot,
    installedVersion: options.installedVersion,
    behaviour: options.behaviour,
    ...options.fake
  });
  const configPath = path.join(codexHome, 'config.toml');
  if (options.prepare) options.prepare({ codexHome, cacheBase, configPath });
  return {
    codexHome,
    fakeCodex,
    configPath,
    cacheBase,
    sentinel,
    cacheBefore: treeDigest(cacheBase),
    configBefore: fs.readFileSync(configPath, 'utf8'),
    codex(args) {
      return spawnSync(process.execPath, [fakeCodex, ...args], { env: { ...process.env, CODEX_HOME: codexHome }, encoding: 'utf8', timeout: 60000, windowsHide: true });
    },
    run(extraArgs = []) {
      return runSetupWrite(codexHome, fakeCodex, { extraArgs });
    },
    calls() {
      return readFakeState(codexHome).calls;
    },
    journal() {
      const journalPath = setup.setupJournalPath(codexHome);
      return fs.existsSync(journalPath) ? JSON.parse(fs.readFileSync(journalPath, 'utf8')) : null;
    }
  };
}

// The journal entry an older setup run leaves when its plugin replacement from `from` to `to`
// never finished; `requested` overrides fields of what it asked for.
const UNFINISHED_STARTED_AT = '2026-12-07T16:05:27.445Z';

function writeUnfinishedReplacement(codexHome, { from, to, requested = {}, step = 'plugin-replacement', rollback = '', ...fields }) {
  writeJson(setup.setupJournalPath(codexHome), {
    schema: 1,
    status: 'in-progress',
    step,
    steps: [step],
    started_at: UNFINISHED_STARTED_AT,
    requested: { marketplace_root: repoRoot, version: to, ...requested },
    preimage: { marketplace_status: 'bound', marketplace_root: repoRoot, config_sha256: 'a'.repeat(64), installed_version: from },
    ...(rollback ? { rollback: { marketplace_root: rollback } } : {}),
    ...fields
  });
}

module.exports = {
  UNFINISHED_STARTED_AT,
  FAKE_CONFIG_PREFIX,
  NO_REAL_CODEX,
  PLUGIN_ADD_CALL,
  PLUGIN_REMOVE_CALL,
  bindingScenario,
  describeRun,
  copyPackageFingerprint,
  readFakeState,
  repoRoot,
  runSetupVerify,
  runSetupWrite,
  tmpRoot,
  treeDigest,
  writeFakeCodex,
  writeInstalledCache,
  writeJson,
  writeOldMarketplace,
  writeUnfinishedReplacement
};
