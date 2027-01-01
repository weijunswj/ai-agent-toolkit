'use strict';
require('./toolkit-test-temp-guard.cjs'); // private temp; fails if real update reports appear

// What counts as a whole hub folder (repo/scripts/toolkit-hub-folder.cjs), and the break list of what a start, or an
// update by hand, takes as fine after a run that was cut off. The real cut-off runs are in the
// toolkit-local-bridge-cut-off*.test.cjs files.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const test = require('node:test');
const { accountCopy, env, installToolkit, repoRoot, script } = require('./support/toolkit-auto-update-fixture.cjs');
const { loadWithCommands } = require('./support/toolkit-fetch-race-fixture.cjs');
const { BRIDGE_VERSION, runRepoValidation } = require('../scripts/toolkit-local-bridge.cjs');
const { ToolkitFolderPart } = require('../scripts/toolkit-remove-parts.cjs');

const hubFolder = () => require('../scripts/toolkit-hub-folder.cjs');
const NEW = '.current.backup-9-2000';
const OLD = '.current.backup-8-1000';
const state = (name) => JSON.stringify({ schema_version: 1, name, repo_path: '' });
const half = (text) => text.slice(0, text.length / 2);

// A folder that holds a hub. put() writes the two records of `name`; without a text one is as a whole folder has it.
function control(t, home = '') {
  const root = home ? path.join(home, '.ai-agent-toolkit') : fs.mkdtempSync(path.join(os.tmpdir(), 'toolkit-hub-folder-'));
  fs.mkdirSync(root, { recursive: true });
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const hub = path.join(root, 'current');
  const manifest = JSON.stringify({ checksum: 'c', hub_path: hub });
  const write = (file, text) => { fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true }); fs.writeFileSync(path.join(root, file), text); };
  const put = (name, records = {}) => {
    for (const [file, text] of Object.entries({ 'manifest.json': manifest, 'state.json': state(name), ...records })) if (text !== null) write(`${name}/${file}`, text);
  };
  const names = () => fs.readdirSync(root).sort();
  return { root, home: home || path.join(root, 'home'), hub, manifest, write, put, names };
}

// Another program holds the files whose path ends in `name` for as long as the test runs.
function hold(t, name) {
  const { readFileSync } = fs;
  t.mock.method(fs, 'readFileSync', (file, ...rest) => {
    if (String(file).endsWith(name)) throw Object.assign(new Error('EBUSY: held'), { code: 'EBUSY' });
    return readFileSync(file, ...rest);
  });
}

test('the newest whole folder set aside goes back in the hub\'s place, and a damaged hub is kept beside it', (t) => {
  const { HubFolder, HUB } = hubFolder();
  const at = control(t);
  const hub = new HubFolder(at.hub);
  assert.equal(hub.stands(), HUB.MISSING);
  assert.equal(hub.newestSetAside(), null);
  at.put(OLD);
  at.put(NEW);
  assert.equal(hub.newestSetAside().state.name, NEW);
  at.put('current', { 'state.json': half(state('current')) });
  assert.equal(hub.stands(), HUB.DAMAGED);
  const damaged = fs.readFileSync(path.join(at.hub, 'state.json'), 'utf8');
  hub.putBack(hub.newestSetAside());
  assert.equal(hub.stands(), HUB.WHOLE);
  assert.equal(JSON.parse(fs.readFileSync(path.join(at.hub, 'state.json'), 'utf8')).name, NEW);
  const [kept] = at.names().filter((name) => !['current', OLD].includes(name));
  assert.equal(fs.readFileSync(path.join(at.root, kept, 'state.json'), 'utf8'), damaged);
  assert.equal(hub.newestSetAside().state.name, OLD, 'the damaged one is never taken for a whole one');
  // A record with a byte order mark reads, as it always did.
  at.put('current', { 'state.json': `\uFEFF${state('current')}` });
  assert.equal(hub.stands(), HUB.WHOLE);
});

test('the checkout this computer updates from is the recorded one, else the one of the whole folder set aside, else the standard one', (t) => {
  const { HubFolder, managedCheckoutIn } = hubFolder();
  const at = control(t);
  const hub = new HubFolder(at.hub);
  assert.equal(hub.recordedCheckout(), '');
  for (const part of ['.git/HEAD', 'skills/a/SKILL.md', 'repo/scripts/toolkit-local-bridge.cjs']) at.write(`source/ai-agent-toolkit/${part}`, '');
  assert.equal(hub.recordedCheckout(), managedCheckoutIn(at.root));
  at.put(OLD, { 'state.json': '{"repo_path":"set-aside"}' });
  assert.equal(hub.recordedCheckout(), 'set-aside');
  at.put('current', { 'state.json': '{"repo_path":"recorded"}' });
  assert.equal(hub.recordedCheckout(), 'recorded');
});

// The break list. Each place takes something as whole, as fine or as Toolkit's own; `right` says what must come of the
// inputs under it, which meet that place's condition as it is written and are still not that thing.
// On main (3.361.1) the hub folder and set-aside places are not there: a start took a missing or half hub for a computer
// without Toolkit (see the cut-off tests). `main` says what each other place did with the input there.
const cannotBeRead = /cannot be read now \(file error EBUSY\)/;

for (const [input, records, held] of [
  ['an empty record', { 'state.json': '' }],
  ['a record that ends half-way, with a whole manifest', { 'state.json': half(state('current')) }],
  ['a record of the right length that a power cut left as zero bytes', { 'state.json': '\0'.repeat(80) }],
  ['a record that reads and is a list', { 'state.json': '[{}]' }],
  ['only the manifest, copied first', { 'state.json': null }],
  ['a record another program holds', {}, 'state.json'],
]) test(`break list: the hub folder counts as whole: ${input}`, (t) => {
  const { HubFolder, HUB } = hubFolder();
  const at = control(t);
  at.put('current', records);
  if (held) hold(t, held);
  const hub = new HubFolder(at.hub);
  // Right: damaged, so the run mends it; held says nothing about it, so the run stops and the next one reads it.
  if (held) assert.throws(() => hub.stands(), cannotBeRead);
  else assert.equal(hub.stands(), HUB.DAMAGED);
});

for (const [input, prepare, right] of [
  ['its record ends half-way', (at) => at.put(NEW, { 'state.json': half(state(NEW)) }), OLD],
  ['its manifest ends half-way', (at) => at.put(NEW, { 'manifest.json': half(at.manifest) }), OLD],
  ['a clean-up took its manifest first', (at) => at.put(NEW, { 'manifest.json': null }), OLD],
  ['it was written for another hub folder', (at) => at.put(NEW, { 'manifest.json': JSON.stringify({ checksum: 'c', hub_path: path.join(at.root, 'other', 'current') }) }), OLD],
  ['it is a link to a folder elsewhere', (at) => { at.put('elsewhere'); fs.symlinkSync(path.join(at.root, 'elsewhere'), path.join(at.root, NEW), 'junction'); }, OLD],
  ['its name only begins like one', (at) => at.put(`${NEW}.old`), OLD],
  ['it is the set-aside copy of another folder', (at) => at.put('.current2.backup-9-2000'), OLD],
  ['another program holds its record', (at, t) => { at.put(NEW); hold(t, path.join(NEW, 'state.json')); }, cannotBeRead],
]) test(`break list: a folder set aside is put back: ${input}`, (t) => {
  const at = control(t);
  at.put(OLD);
  prepare(at, t);
  const find = () => new (hubFolder().HubFolder)(at.hub).newestSetAside();
  const before = at.names();
  // Right: never that one. The older whole one is used, and nothing is deleted.
  if (right instanceof RegExp) assert.throws(find, right);
  else assert.equal(find().state.name, right);
  assert.deepEqual(at.names(), before);
});

for (const [input, parts] of [
  ['an empty folder', []],
  ['a copy without Git', ['skills/a/SKILL.md', 'repo/scripts/toolkit-local-bridge.cjs']],
  ['another repository with skills of its own', ['.git/HEAD', 'skills/a/SKILL.md']],
  ['a clone that stopped before its files came', ['.git/HEAD']],
]) test(`break list: the standard folder counts as Toolkit's own: ${input}`, (t) => {
  const at = control(t);
  fs.mkdirSync(path.join(at.root, 'source', 'ai-agent-toolkit'), { recursive: true });
  for (const part of parts) at.write(`source/ai-agent-toolkit/${part}`, '');
  // Right: it is no checkout, so no record is made for it.
  assert.equal(new (hubFolder().HubFolder)(at.hub).managedCheckout(), '');
});

// The two places of the last-check record: one that does not read counts as none, and a matching one skips the look at
// the remote. The remote is one release ahead here. Right: it is asked, and the start updates.
const HEAD = 'a'.repeat(40);
for (const [input, record, main] of [
  ['an empty record', '', 'stopped the start'],
  ['a record that ends half-way', (whole) => half(whole), 'stopped the start'],
  ['a record that is a list', '[]', 'asked'],
  ['a record another program holds', (whole) => whole, 'stopped the start', true],
  ['a record from a clock that was ahead', (whole) => whole.replace(/"checked_at":"[^"]+"/, '"checked_at":"2999-01-01T00:00:00.000Z"'), 'asked'],
  ['a whole record without its time', (whole) => whole.replace(/,"checked_at":"[^"]+"/, ''), 'asked'],
]) test(`break list: the last look at the remote still counts: ${input} (main: ${main})`, (t) => {
  const at = control(t);
  const asked = [];
  const git = (program, args) => {
    asked.push(args[0]);
    return { status: 0, stdout: args[0] === 'ls-remote' ? `${'b'.repeat(40)}\trefs/heads/main\n` : `${HEAD}\nmain\n`, stderr: '' };
  };
  const whole = JSON.stringify({ schema_version: 1, repo_path: at.root, branch: 'main', commit: HEAD, checked_at: new Date().toISOString() });
  const args = { hub: at.hub, hook: true, write: true, syncSource: 'claude-plugin' };
  const recorded = { repo_path: at.root, repo_branch: 'main', last_repo_update_status: 'updated', last_repo_update_to_commit: HEAD, bridge_versions_by_source: { 'claude-plugin': BRIDGE_VERSION } };
  const { checkoutAlreadyCurrent } = loadWithCommands('toolkit-local-bridge.cjs', ['checkoutAlreadyCurrent'], git, at.root);
  t.mock.method(console, 'log', () => {});
  at.write('remote-check.json', whole);
  assert.equal(checkoutAlreadyCurrent(args, recorded), true, 'a whole record of a moment ago still saves the look');
  assert.deepEqual(asked, []);
  at.write('remote-check.json', typeof record === 'function' ? record(whole) : record);
  if (input.includes('holds')) hold(t, 'remote-check.json');
  assert.equal(checkoutAlreadyCurrent(args, recorded), false);
  assert.ok(asked.includes('ls-remote'), 'the remote is asked');
});

const bridge = (at, flags, pluginRoot) => spawnSync(process.execPath, [script, '--hub', at.hub, ...flags], { cwd: at.root, encoding: 'utf8', timeout: 120000, env: env(at.home, { CLAUDE_PLUGIN_ROOT: pluginRoot }) });

test('with a damaged hub folder and no whole one, the Claude app\'s copy leaves the new record to the Toolkit folder\'s own script', (t) => {
  const at = control(t);
  at.put('current', { 'state.json': half(state('current')) });
  for (const part of ['.git/HEAD', 'skills/a/SKILL.md']) at.write(`source/ai-agent-toolkit/${part}`, '');
  at.write('source/ai-agent-toolkit/repo/scripts/toolkit-local-bridge.cjs', "console.log(`its own script runs for ${process.env.TOOLKIT_BRIDGE_HANDOFF_FROM ? 'the app' : 'nobody'}`);");
  const run = bridge(at, ['--hook', '--sync-enabled', '--write', '--sync-source', 'claude-plugin'], accountCopy(path.join(at.root, 'home')));
  assert.match(run.stdout, /^its own script runs for the app$/m, run.stdout + run.stderr);
  assert.equal(fs.readFileSync(path.join(at.hub, 'state.json'), 'utf8'), half(state('current')));
});

// The real bridge beside a hub folder that is gone and a whole one set aside. Right: these runs change nothing there.
for (const [input, flags, right, prepare = () => {}, status = 0] of [
  ['a look at how things stand', ['--audit'], /hub/i],
  ['a dry run', ['--enable-auto-sync'], /dry.run/i],
  ['a session of a test copy', ['--hook', '--sync-enabled', '--write', '--sync-source', 'claude-plugin'], /uninstalled Toolkit copy/],
  ['another run is at work there', ['--repo-update-now', '--write'], /FAIL: Toolkit bridge lock at .* is held by live process/, (at) => at.write('update.lock', JSON.stringify({ created_at: new Date().toISOString(), pid: process.pid, token: 'other' })), 1],
]) test(`break list: a run mends the hub folder: ${input}`, (t) => {
  const at = control(t);
  at.put(OLD);
  prepare(at);
  const before = at.names();
  const run = bridge(at, flags, repoRoot);
  assert.equal(run.status, status, run.stdout + run.stderr);
  assert.match(run.stdout + run.stderr, right);
  assert.doesNotMatch(run.stdout, /put back|A new one was made/);
  assert.deepEqual(at.names().filter((name) => name !== 'home'), before);
});

// No hub folder, no whole one set aside and no Toolkit folder in its standard place. Where any is set aside, whole or
// not, a hub stood here: each way to start then says why nothing is updated, and none writes a record. Where none is,
// Toolkit was never set up here, and each says what it always said.
const NONE_LEFT = "Toolkit's update record is damaged, no whole copy of it is left, and no Toolkit folder is in its usual place, so nothing is updated. Say `setup toolkit`";
const CLAUDE = ['--hook', '--sync-enabled', '--write', '--sync-source', 'claude-plugin'];
const WAYS = {
  'by hand': (at) => bridge(at, ['--repo-update-now', '--write'], repoRoot),
  Codex: (at) => spawnSync(process.execPath, [path.join(repoRoot, 'repo', 'scripts', 'toolkit-codex-session-start.cjs'), '--hook', '--sync-enabled', '--write', '--sync-source', 'codex-plugin'],
    { cwd: at.root, input: '', encoding: 'utf8', timeout: 120000, env: env(at.home, { PLUGIN_ROOT: repoRoot }) }),
  'Claude Code': (at) => { installToolkit(at.home, repoRoot); return bridge(at, CLAUDE, repoRoot); },
  'the Claude app\'s copy': (at) => bridge(at, CLAUDE, accountCopy(at.home)),
};
// The hub in the place it has in a home, where a Codex start looks for it.
const homeHub = (t) => { const home = fs.mkdtempSync(path.join(os.tmpdir(), 'toolkit-hub-home-')); t.after(() => fs.rmSync(home, { recursive: true, force: true })); return control(t, home); };
const said = (run) => `${run.stdout}${run.stderr}`.trim();

for (const [way, start] of Object.entries(WAYS)) {
  test(`with only a damaged hub folder set aside, ${way} says that nothing is updated and writes no record`, (t) => {
    const at = homeHub(t);
    at.put(OLD, { 'state.json': half(state(OLD)) });
    const run = start(at);
    assert.equal(run.status, way === 'by hand' ? 1 : 0, said(run));
    if (way === 'Codex') assert.equal(said(run), 'Toolkit SessionStart skipped optional maintenance safely. Run `setup toolkit` in Codex to repair the installed hook.');
    else assert.equal(said(run), `${way === 'by hand' ? 'FAIL:' : 'Toolkit local bridge hook skipped:'} ${NONE_LEFT}`);
    assert.equal(fs.existsSync(at.hub), false);
    assert.equal(fs.readFileSync(path.join(at.root, OLD, 'state.json'), 'utf8'), half(state(OLD)));
  });

  test(`where Toolkit was never set up, ${way} says what it always said`, (t) => {
    const at = homeHub(t);
    const run = start(at);
    assert.equal(run.status, 0, said(run));
    assert.match(said(run), { 'by hand': /^Toolkit local bridge sync complete\.$/, Codex: /^$/ }[way] || /^Toolkit: this session runs an uninstalled Toolkit copy/);
  });
}

// Each input leaves no hub folder and no whole one. Right: it is never taken for a computer Toolkit was never set up on.
// The first three are real updates by hand. (main: each said "sync complete".)
const refuse = (t, name, blocked, code = 'EPERM') => {
  const real = fs[name];
  t.mock.method(fs, name, (file, ...rest) => { if (String(file) === blocked) throw Object.assign(new Error(`${code}: refused`), { code }); return real(file, ...rest); });
};
for (const [input, prepare, right] of [
  ['one that is empty', (at) => fs.mkdirSync(path.join(at.root, OLD))],
  ['a file that stood in the hub\'s place', (at) => at.write(OLD, 'x')],
  ['two, both damaged', (at) => { at.put(OLD, { 'state.json': '' }); at.put(NEW, { 'manifest.json': null }); }],
  ['the folder they are in cannot be listed', (at, t) => { at.put(OLD, { 'state.json': '' }); refuse(t, 'readdirSync', at.root); }, /EPERM/],
]) test(`break list: no hub ever stood here: set aside is ${input}`, (t) => {
  const at = control(t);
  prepare(at, t);
  if (right) { assert.throws(() => new (hubFolder().HubFolder)(at.hub).wasHere(), right); return; }
  const before = at.names();
  assert.equal(said(bridge(at, ['--repo-update-now', '--write'], repoRoot)), `FAIL: ${NONE_LEFT}`);
  assert.deepEqual(at.names().filter((name) => !['home', 'update.lock'].includes(name)), before);
});

// Right: a checkout that is there is found, and one that may not be looked at stops the run. (main: never looked for.)
for (const [input, prepare, right] of [
  ['its .git is a file, as in a worktree', (at, folder) => at.write(`${folder}/.git`, 'gitdir: x')],
  ['the folder is a link to the checkout', (at, folder) => { fs.renameSync(path.join(at.root, folder), path.join(at.root, 'elsewhere')); fs.symlinkSync(path.join(at.root, 'elsewhere'), path.join(at.root, folder), 'junction'); }],
  ['its .git may not be looked at', (at, folder, t) => { refuse(t, 'statSync', path.join(at.root, folder, '.git')); t.mock.method(fs, 'existsSync', () => false); }, /EPERM/],
  ['its script may not be looked at', (at, folder, t) => { refuse(t, 'statSync', path.join(at.root, folder, 'repo', 'scripts', 'toolkit-local-bridge.cjs'), 'EACCES'); t.mock.method(fs, 'existsSync', () => false); }, /EACCES/],
]) test(`break list: no Toolkit folder is in its usual place: ${input}`, (t) => {
  const at = control(t);
  const folder = path.join('source', 'ai-agent-toolkit');
  for (const part of [...(input.includes('worktree') ? [] : ['.git/HEAD']), 'skills/a/SKILL.md', 'repo/scripts/toolkit-local-bridge.cjs']) at.write(`${folder}/${part}`, '');
  prepare(at, folder, t);
  const hub = new (hubFolder().HubFolder)(at.hub);
  if (right) assert.throws(() => hub.managedCheckout(), right);
  else assert.equal(hub.managedCheckout(), path.join(at.root, folder));
});

// Setup names the Toolkit folder, so its run needs none in the usual place. Right: it still takes the settings back from
// a whole hub folder, keeps a damaged one and waits for another run. (main: lost the settings of the first two.)
const RETENTION = 21;
const setBefore = (at, name) => at.put(name, { 'state.json': JSON.stringify({ schema_version: 1, update_report_retention_days: RETENTION }) });
for (const [input, prepare, right] of [
  ['a whole one is set aside', (at) => setBefore(at, OLD), RETENTION],
  ['a damaged one stands and a whole one is set aside', (at) => { at.put('current', { 'state.json': '' }); setBefore(at, OLD); }, RETENTION],
  ['only a damaged one is set aside', (at) => at.put(OLD, { 'state.json': '' }), 7],
  ['another run is at work', (at) => { setBefore(at, OLD); at.write('update.lock', JSON.stringify({ created_at: new Date().toISOString(), pid: process.pid, token: 'other' })); }, null],
]) test(`break list: setup names the Toolkit folder itself: ${input}`, (t) => {
  const at = control(t);
  prepare(at);
  const run = bridge(at, ['--repo-path', repoRoot, '--enable-auto-sync', '--write'], repoRoot);
  if (right === null) { assert.match(said(run), /FAIL: Toolkit bridge lock at .* is held by live process/); assert.equal(fs.existsSync(at.hub), false); return; }
  assert.equal(run.status, 0, said(run));
  const recorded = JSON.parse(fs.readFileSync(path.join(at.hub, 'state.json'), 'utf8'));
  assert.equal(recorded.update_report_retention_days, right, said(run));
  assert.equal(path.resolve(recorded.repo_path), repoRoot);
  if (right !== RETENTION) assert.equal(fs.readFileSync(path.join(at.root, OLD, 'state.json'), 'utf8'), '');
});

// The long list of tests no longer runs after an update by hand. Right: what the short check is there for still stops it.
const LIGHT = 'repo/tests/toolkit-local-bridge-hook-light.test.cjs';
const VALIDATE = 'repo/scripts/validate-toolkit.cjs';
// Inside a test Node runs no second `node --test` and calls it passed, so the checks run as outside one.
const check = (folder) => {
  const { NODE_TEST_CONTEXT } = process.env;
  delete process.env.NODE_TEST_CONTEXT;
  try { return runRepoValidation(folder); }
  finally { if (NODE_TEST_CONTEXT !== undefined) process.env.NODE_TEST_CONTEXT = NODE_TEST_CONTEXT; }
};
for (const [input, files] of [
  ['the file check fails', { [VALIDATE]: 'process.exitCode = 1;' }],
  ['the bridge of the new release does not load', { [LIGHT]: "require('./no-such-bridge.cjs');" }],
  ['one of two tests fails', { [LIGHT]: "const test = require('node:test'); test('a', () => {}); test('b', () => { throw new Error('b'); });" }],
  ['the new release has no short check', { [LIGHT]: null }],
]) test(`break list: an updated folder passes its checks by hand: ${input} (main: stopped)`, (t) => {
  const at = control(t);
  for (const [file, text] of Object.entries({ [VALIDATE]: '', [LIGHT]: "require('node:test')('a', () => {});", ...files })) if (text !== null) at.write(file, text);
  assert.throws(() => check(at.root), (error) => error.repoUpdateStatus === 'validation-failed');
});

test('an updated folder whose two checks pass is taken', (t) => {
  const at = control(t);
  at.write(VALIDATE, '');
  at.write(LIGHT, "require('node:test')('a', () => {});");
  assert.equal(check(at.root).status, 'passed');
});

test('break list: a record a run was cut off while writing is Toolkit\'s to remove; a file only named like one stays (main: stays)', (t) => {
  const at = control(t);
  const uuid = '01234567-89ab-cdef-0123-456789abcdef';
  for (const name of ['remote-check.json.mine.tmp', `remote-check.json.12.${uuid}.tmp.bak`, `my-remote-check.json.12.${uuid}.tmp`, `notes.json.12.${uuid}.tmp`, 'remote-check.json.bak']) at.write(`.ai-agent-toolkit/${name}`, '');
  const own = ['agent-rules-notices.json', 'hook-skips.json', 'remote-check.json'].map((name) => `${name}.12.${uuid}.tmp`);
  const going = () => new ToolkitFolderPart({ home: at.root, plugins: () => ({}) }).goingEntries();
  assert.deepEqual(going(), []);
  for (const name of own) at.write(`.ai-agent-toolkit/${name}`, '');
  assert.deepEqual(going(), own);
});
